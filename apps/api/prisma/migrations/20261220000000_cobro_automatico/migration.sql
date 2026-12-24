-- ===========================================================================
-- Cobro automático mensual con Mercado Pago (diseño 2026-12-15): la suscripción de cobro de cada
-- membresía, el interruptor por gimnasio y la función `cobro_automatico` de los planes.
-- Corexa guarda el estado *deseado* de la suscripción; `desalineada` marca lo que falta llevar a
-- Mercado Pago. Nada se borra: las suscripciones se cancelan.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- La suscripción de cobro de una membresía. Un cargo aprobado se convierte en una fila de
-- `cobros_en_linea` ligada a ella (columna `suscripcion_id`, más abajo).
-- ---------------------------------------------------------------------------
CREATE TABLE "suscripciones_cobro" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "membresia_id" UUID NOT NULL,
  "enlace_id" UUID NOT NULL,
  -- El preapproval en Mercado Pago; nulo hasta que se crea allá.
  "proveedor_suscripcion_id" VARCHAR(80),
  -- Solo va a Mercado Pago y a los avisos de cambio de monto. Eliminar los datos del socio lo vacía.
  "correo_pagador" VARCHAR(254) NOT NULL,
  "monto" INTEGER NOT NULL,
  -- Un monto nuevo (más alto) y desde cuándo rige; los dos nulos o los dos con valor.
  "monto_nuevo" INTEGER,
  "rige_desde" DATE,
  "periodo_meses" SMALLINT NOT NULL,
  "proximo_cargo" DATE,
  "estado" VARCHAR(12) NOT NULL DEFAULT 'pendiente',
  -- Lo deseado en Corexa todavía no está en Mercado Pago.
  "desalineada" BOOLEAN NOT NULL DEFAULT false,
  "sincronizada_en" TIMESTAMPTZ(6),
  "motivo_cancelacion" VARCHAR(60),
  "cancelada_por" UUID,
  "cancelada_en" TIMESTAMPTZ(6),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "suscripciones_cobro_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "suscripciones_cobro_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "suscripciones_cobro_gimnasio_id_membresia_id_fkey" FOREIGN KEY ("gimnasio_id", "membresia_id")
    REFERENCES "membresias" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "suscripciones_cobro_gimnasio_id_enlace_id_fkey" FOREIGN KEY ("gimnasio_id", "enlace_id")
    REFERENCES "enlaces_pago" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "suscripciones_cobro_cancelada_por_fkey" FOREIGN KEY ("cancelada_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "suscripciones_cobro_estado_check" CHECK (
    "estado" IN ('pendiente', 'activa', 'pausada', 'cancelada')
  ),
  CONSTRAINT "suscripciones_cobro_monto_check" CHECK ("monto" > 0),
  CONSTRAINT "suscripciones_cobro_monto_nuevo_check" CHECK ("monto_nuevo" IS NULL OR "monto_nuevo" > 0),
  CONSTRAINT "suscripciones_cobro_cambio_de_monto_check" CHECK (
    ("monto_nuevo" IS NULL) = ("rige_desde" IS NULL)
  ),
  CONSTRAINT "suscripciones_cobro_periodo_meses_check" CHECK ("periodo_meses" > 0)
);
CREATE UNIQUE INDEX "suscripciones_cobro_gimnasio_id_id_key"
  ON "suscripciones_cobro" ("gimnasio_id", "id");
-- Una suscripción de Mercado Pago pertenece a una sola fila por gimnasio (los avisos llegan repetidos).
CREATE UNIQUE INDEX "suscripciones_cobro_gimnasio_id_proveedor_suscripcion_id_key"
  ON "suscripciones_cobro" ("gimnasio_id", "proveedor_suscripcion_id");
-- A lo sumo una suscripción vigente (no cancelada) por membresía; las canceladas se acumulan.
CREATE UNIQUE INDEX "suscripciones_cobro_vigente_key"
  ON "suscripciones_cobro" ("gimnasio_id", "membresia_id")
  WHERE "estado" <> 'cancelada';
CREATE INDEX "suscripciones_cobro_gimnasio_id_membresia_id_idx"
  ON "suscripciones_cobro" ("gimnasio_id", "membresia_id");
CREATE INDEX "suscripciones_cobro_gimnasio_id_estado_idx"
  ON "suscripciones_cobro" ("gimnasio_id", "estado");
-- La tarea de sincronización busca solo lo que falta llevar a Mercado Pago.
CREATE INDEX "suscripciones_cobro_desalineada_idx"
  ON "suscripciones_cobro" ("gimnasio_id") WHERE "desalineada";

ALTER TABLE "suscripciones_cobro" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "suscripciones_cobro_aislamiento" ON "suscripciones_cobro"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "suscripciones_cobro" TO corexa_aplicacion;
-- No cambian ni el gimnasio, ni la membresía, ni el enlace, ni cuándo se creó.
GRANT UPDATE ("proveedor_suscripcion_id", "correo_pagador", "monto", "monto_nuevo", "rige_desde",
              "periodo_meses", "proximo_cargo", "estado", "desalineada", "sincronizada_en",
              "motivo_cancelacion", "cancelada_por", "cancelada_en", "actualizado_en")
  ON "suscripciones_cobro" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Cada cargo de una suscripción queda como un cobro en línea ligado a ella.
-- ---------------------------------------------------------------------------
ALTER TABLE "cobros_en_linea" ADD COLUMN "suscripcion_id" UUID;
ALTER TABLE "cobros_en_linea"
  ADD CONSTRAINT "cobros_en_linea_gimnasio_id_suscripcion_id_fkey"
    FOREIGN KEY ("gimnasio_id", "suscripcion_id")
    REFERENCES "suscripciones_cobro" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE INDEX "cobros_en_linea_gimnasio_id_suscripcion_id_idx"
  ON "cobros_en_linea" ("gimnasio_id", "suscripcion_id");

-- ---------------------------------------------------------------------------
-- El interruptor del cobro automático, por gimnasio y apagado por defecto. Solo se enciende con
-- el cobro en línea encendido (que a su vez exige la cuenta conectada).
-- ---------------------------------------------------------------------------
ALTER TABLE "cuentas_cobro"
  ADD COLUMN "automatico_encendido" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "cuentas_cobro_automatico_encendido_check"
    CHECK (NOT "automatico_encendido" OR "encendido");
GRANT UPDATE ("automatico_encendido") ON "cuentas_cobro" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- La función `cobro_automatico` es una más de las que puede traer un plan comercial.
-- ---------------------------------------------------------------------------
ALTER TABLE "planes_comerciales" DROP CONSTRAINT "planes_comerciales_funciones_check";
ALTER TABLE "planes_comerciales"
  ADD CONSTRAINT "planes_comerciales_funciones_check"
    CHECK ("funciones" <@ ARRAY['cobro_en_linea', 'cobro_automatico']::text[]);

-- ---------------------------------------------------------------------------
-- Eliminar los datos de un socio: sus suscripciones de cobro automático cuentan como historial
-- (apuntan a su membresía y a su enlace), se cancelan y pierden el correo. Es la función vigente
-- (20261218000500) con esos cambios. CREATE OR REPLACE conserva sus permisos.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION eliminar_datos_socio(p_socio uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_g uuid := public.app_gimnasio_id();
  v_s public.socios%ROWTYPE;
  v_mem uuid[];
  v_mem_vigentes uuid[];
  v_pag uuid[];
  v_asi uuid[];
  v_rec uuid[];
  v_aud_socio uuid[];
  v_aud_otras uuid[];
  v_sol uuid[];
  v_cob uuid[];
  v_sus uuid[];
  v_tiene_historial boolean;
  v_red jsonb := '[]'::jsonb;
  v_tmp jsonb;
  v_membresias jsonb := '[]'::jsonb;
  v_recordatorios jsonb := '[]'::jsonb;
BEGIN
  IF v_g IS NULL THEN
    RAISE EXCEPTION 'se necesita el contexto de un gimnasio' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Bloquea al socio: dos eliminaciones simultáneas se turnan y la segunda ve el resultado.
  SELECT * INTO v_s FROM public.socios WHERE id = p_socio AND gimnasio_id = v_g FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'no_existe';
  END IF;
  IF v_s.eliminado_en IS NOT NULL THEN
    RETURN 'ya_eliminado';
  END IF;

  -- Las solicitudes pendientes del socio se bloquean antes que el resto, en el mismo orden que
  -- usa quien las aprueba (primero la solicitud, después el socio o su membresía): así no se
  -- traban una a la otra.
  PERFORM 1 FROM public.solicitudes_aprobacion
   WHERE gimnasio_id = v_g AND socio_id = p_socio AND estado = 'pendiente' FOR UPDATE;

  -- Se turna con un pago o un ingreso que se esté registrando: sin esto, su texto libre
  -- (referencia, motivo) podría confirmarse después de leerlo aquí y quedar sin redactar.
  -- Es el mismo bloqueo que toma el registro de ingresos (asistencia/servicio.ts) y el de
  -- pedir una solicitud (solicitudes/servicio.ts).
  PERFORM pg_advisory_xact_lock(hashtextextended(p_socio::text, 0));

  -- Lo que estaba pendiente deja de poder aprobarse: sin los datos del socio, ya no hay nada
  -- que anular ni a quién autorizar, y quien la resolviera podría escribir su nombre en un
  -- motivo de rechazo que nadie redactaría. Queda cerrada como vencida.
  UPDATE public.solicitudes_aprobacion
     SET estado = 'vencida', resuelta_en = now()
   WHERE gimnasio_id = v_g AND socio_id = p_socio AND estado = 'pendiente';
  PERFORM 1 FROM public.membresias WHERE socio_id = p_socio FOR UPDATE;

  v_mem := ARRAY(SELECT id FROM public.membresias WHERE socio_id = p_socio);
  v_mem_vigentes := ARRAY(
    SELECT id FROM public.membresias WHERE socio_id = p_socio AND estado <> 'terminada');
  v_pag := ARRAY(SELECT id FROM public.pagos WHERE membresia_id = ANY(v_mem));
  v_asi := ARRAY(SELECT id FROM public.asistencias WHERE socio_id = p_socio);
  v_rec := ARRAY(SELECT id FROM public.recordatorios WHERE membresia_id = ANY(v_mem));
  v_cob := ARRAY(SELECT id FROM public.cobros_en_linea WHERE membresia_id = ANY(v_mem));
  v_sus := ARRAY(SELECT id FROM public.suscripciones_cobro WHERE membresia_id = ANY(v_mem));
  -- Un socio con enlace de pago que ya abrió un cobro, o que tiene una suscripción de cobro
  -- automático, también cuenta como con historial: cobro y suscripción apuntan a su membresía y a
  -- su enlace, y esas filas no se borran.
  v_tiene_historial := cardinality(v_pag) > 0 OR cardinality(v_asi) > 0
    OR cardinality(v_cob) > 0 OR cardinality(v_sus) > 0;

  -- Auditoría: la del propio socio se vacía; la de sus membresías, pagos e ingresos solo si
  -- trae texto libre (motivo o referencia). La fila no se borra: queda quién hizo qué y cuándo.
  v_aud_socio := ARRAY(
    SELECT id FROM public.auditoria
    WHERE gimnasio_id = v_g AND entidad = 'socio' AND entidad_id = p_socio);
  v_aud_otras := ARRAY(
    SELECT id FROM public.auditoria
    WHERE gimnasio_id = v_g
      AND NOT (entidad = 'socio' AND entidad_id = p_socio)
      AND (datos ->> 'socioId' = p_socio::text OR entidad_id = ANY(v_mem || v_pag || v_asi))
      AND (datos::text LIKE '%motivo%' OR datos::text LIKE '%referencia%'));
  v_red := v_red
    || public._socio_redactar('auditoria', 'datos', '''{"redactado": true}''::jsonb', v_aud_socio)
    || public._socio_redactar('auditoria', 'datos', '''{"redactado": true}''::jsonb', v_aud_otras);

  -- El RUT también puede estar en el detalle de errores de una importación.
  WITH v AS (
    SELECT id, detalle_errores AS viejo FROM public.importaciones
    WHERE gimnasio_id = v_g AND detalle_errores::text LIKE '%' || v_s.rut || '%'
  ), c AS (
    UPDATE public.importaciones t
    SET detalle_errores = replace(v.viejo::text, v_s.rut, 'ELIMINADO')::jsonb
    FROM v WHERE t.id = v.id RETURNING v.id, v.viejo
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           't', 'importaciones', 'id', c.id, 'c', 'detalle_errores', 'v', c.viejo)), '[]'::jsonb)
  INTO v_tmp FROM c;
  v_red := v_red || v_tmp;

  -- Las solicitudes de aprobación del socio traen texto libre (el motivo de quien pidió y el de
  -- quien rechazó, que pudieron nombrar a alguien). Se vacían en los dos casos, también al borrar
  -- del todo: las filas se conservan, sin llave hacia el socio. La restauración las devuelve.
  v_sol := ARRAY(
    SELECT id FROM public.solicitudes_aprobacion WHERE gimnasio_id = v_g AND socio_id = p_socio);
  v_red := v_red
    || public._socio_redactar('solicitudes_aprobacion', 'motivo', '''(eliminado)''', v_sol)
    || public._socio_redactar('solicitudes_aprobacion', 'motivo_rechazo', '''(eliminado)''', v_sol);

  IF v_tiene_historial THEN
    -- Su membresía termina: así no se le puede registrar un pago, congelar ni cambiar el plan,
    -- y deja de contar en lo que se espera cobrar. La restauración la devuelve a como estaba.
    -- Textos libres de los registros que se conservan.
    v_red := v_red
      || public._socio_redactar('membresias', 'estado', '''terminada''::public.estado_membresia', v_mem_vigentes)
      || public._socio_redactar('pagos', 'referencia', '''(eliminado)''', v_pag)
      || public._socio_redactar('pagos', 'motivo_anulacion', '''(eliminado)''', v_pag)
      || public._socio_redactar('membresias', 'motivo_precio_especial', '''(eliminado)''', v_mem)
      || public._socio_redactar('membresias', 'motivo_congelamiento', '''(eliminado)''', v_mem)
      || public._socio_redactar('asistencias', 'motivo_anulacion', '''(eliminado)''', v_asi)
      || public._socio_redactar('recordatorios', 'error', 'NULL', v_rec)
      -- La nota de quien resolvió un cobro en línea. El motivo es un texto fijo y se conserva.
      || public._socio_redactar('cobros_en_linea', 'nota', '''(eliminado)''', v_cob)
      -- El correo del pagador de sus suscripciones de cobro automático (vacío, no nulo).
      || public._socio_redactar('suscripciones_cobro', 'correo_pagador', '''''', v_sus);

    -- Sus suscripciones se cancelan y quedan marcadas como desalineadas: la tarea de
    -- sincronización las cancela en Mercado Pago (aquí no se llama a nadie fuera de la base). Una
    -- que ya estaba cancelada conserva su marca, que puede o no estar pendiente de sincronizar.
    UPDATE public.suscripciones_cobro
    SET estado = 'cancelada', desalineada = true, motivo_cancelacion = 'socio_eliminado',
        cancelada_en = now(), actualizado_en = now()
    WHERE id = ANY(v_sus) AND estado <> 'cancelada';

    -- Ningún aviso pendiente sale después de la eliminación.
    UPDATE public.recordatorios
    SET estado = 'omitido', motivo_omision = 'socio eliminado', actualizado_en = now()
    WHERE id = ANY(v_rec) AND estado IN ('pendiente', 'fallido');

    UPDATE public.socios
    SET rut = public._socio_rut_de_reemplazo(),
        rut_pendiente = false,
        nombre = 'Socio',
        apellido = 'eliminado',
        telefono = '+56900000000',
        email = NULL,
        fecha_nacimiento = NULL,
        fecha_ingreso = NULL,
        sexo = NULL,
        acepta_whatsapp = false,
        acepta_whatsapp_en = NULL,
        acepta_correo = false,
        acepta_correo_en = NULL,
        activo = false,
        eliminado_en = now(),
        codigo_acceso = public.generar_codigo_acceso(),
        codigo_acceso_creado_en = now(),
        codigo_acceso_enviado_en = NULL,
        actualizado_en = now()
    WHERE id = p_socio;
  ELSE
    SELECT coalesce(jsonb_agg(to_jsonb(m)), '[]'::jsonb) INTO v_membresias
    FROM public.membresias m WHERE m.socio_id = p_socio;
    SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) INTO v_recordatorios
    FROM public.recordatorios r WHERE r.id = ANY(v_rec);

    DELETE FROM public.recordatorios WHERE id = ANY(v_rec);
    -- Sin cobros, sus enlaces de pago no tienen nada que respaldar y se borran con el socio.
    DELETE FROM public.enlaces_pago WHERE socio_id = p_socio;
    DELETE FROM public.membresias WHERE socio_id = p_socio;
    DELETE FROM public.socios WHERE id = p_socio;
  END IF;

  INSERT INTO public.socios_papelera
    (gimnasio_id, socio_id, tipo, socio, membresias, recordatorios, redactados, purgar_en)
  VALUES
    (v_g, p_socio, CASE WHEN v_tiene_historial THEN 'anonimizado' ELSE 'borrado' END,
     to_jsonb(v_s), v_membresias, v_recordatorios, v_red, now() + interval '7 days' - interval '1 hour');

  RETURN CASE WHEN v_tiene_historial THEN 'anonimizado' ELSE 'borrado' END;
END
$$;


-- ---------------------------------------------------------------------------
-- Un gimnasio sin socios no puede tener suscripciones, pero se borran igual (después de los cobros
-- que las referencian y antes de los enlaces) por si algún día cambia esa regla. Es la función
-- vigente (20261219000100) con esa única línea más.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION eliminar_gimnasio_vacio() RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_gimnasio uuid := public.app_gimnasio_id();
BEGIN
  IF NOT public.app_es_superadmin() THEN
    RAISE EXCEPTION 'solo el superadmin puede eliminar gimnasios'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Bloquea la fila: nadie puede agregar un socio mientras se revisa y se borra.
  PERFORM 1 FROM public.gimnasios WHERE id = v_gimnasio FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'no_existe';
  END IF;
  IF EXISTS (SELECT 1 FROM public.socios WHERE gimnasio_id = v_gimnasio) THEN
    RETURN 'con_socios';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pagos_suscripcion WHERE gimnasio_id = v_gimnasio) THEN
    RETURN 'con_pagos';
  END IF;

  DELETE FROM public.cobros_en_linea WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.suscripciones_cobro WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.enlaces_pago WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.cuentas_cobro WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.dispositivos_asistencia WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.carteles_asistencia WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.importaciones WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.avisos_pago_suscripcion WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.solicitudes_plan WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.aceptaciones_terminos WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.sesiones
    WHERE usuario_id IN (SELECT id FROM public.usuarios WHERE gimnasio_id = v_gimnasio);
  DELETE FROM public.tokens_recuperacion
    WHERE usuario_id IN (SELECT id FROM public.usuarios WHERE gimnasio_id = v_gimnasio);
  UPDATE public.suscripciones SET referido_por_id = NULL WHERE referido_por_id = v_gimnasio;
  DELETE FROM public.suscripciones WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.planes WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.usuarios WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.gimnasios WHERE id = v_gimnasio;
  RETURN 'eliminado';
END
$$;
