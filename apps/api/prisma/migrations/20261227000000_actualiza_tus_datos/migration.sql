-- ===========================================================================
-- Actualiza tus datos (diseño 2026-12-25): el socio escribe sus datos desde un QR y recepción
-- los aprueba. Aquí van el interruptor por gimnasio, el código del QR y los envíos.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- El interruptor nace apagado. Solo lo escribe el superadmin: la política "gimnasios_cambios"
-- (20261127000400) limita todo UPDATE de "gimnasios" a su contexto y al gimnasio fijado.
-- ---------------------------------------------------------------------------
ALTER TABLE "gimnasios" ADD COLUMN "actualizar_datos" BOOLEAN NOT NULL DEFAULT false;
GRANT UPDATE ("actualizar_datos") ON "gimnasios" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- El código del QR, con la forma del cartel de ingreso y distinto de él: apagar uno no afecta
-- al otro. Va impreso, así que no es secreto. No se borra: se desactiva.
-- ---------------------------------------------------------------------------
CREATE TABLE "codigos_datos" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "codigo" CHAR(22) NOT NULL,
  "creado_por" UUID NOT NULL,
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "desactivado_en" TIMESTAMPTZ(6),
  "desactivado_por" UUID,
  CONSTRAINT "codigos_datos_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "codigos_datos_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "codigos_datos_creado_por_fkey" FOREIGN KEY ("creado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "codigos_datos_desactivado_por_fkey" FOREIGN KEY ("desactivado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "codigos_datos_codigo_check" CHECK ("codigo" ~ '^[A-Za-z0-9_-]{22}$')
);
CREATE UNIQUE INDEX "codigos_datos_codigo_key" ON "codigos_datos" ("codigo");
-- A lo sumo un código activo por gimnasio.
CREATE UNIQUE INDEX "codigos_datos_activo_key"
  ON "codigos_datos" ("gimnasio_id") WHERE "desactivado_en" IS NULL;

ALTER TABLE "codigos_datos" ENABLE ROW LEVEL SECURITY;
-- El usuario tiene que ser del mismo gimnasio: la llave foránea sola no lo comprueba.
CREATE POLICY "codigos_datos_aislamiento" ON "codigos_datos"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK (
    "gimnasio_id" = app_gimnasio_id()
    AND EXISTS (
      SELECT 1 FROM "usuarios" u
      WHERE u."id" = "codigos_datos"."creado_por"
        AND u."gimnasio_id" = "codigos_datos"."gimnasio_id"
    )
  );
GRANT SELECT, INSERT ON "codigos_datos" TO corexa_aplicacion;
GRANT UPDATE ("desactivado_en", "desactivado_por") ON "codigos_datos" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Lo que envía el socio, mientras nadie lo revise. No lleva socio: el envío no sabe quién es.
-- Hay uno por RUT en cada gimnasio y un reenvío lo reemplaza. "creado_en" es del primer envío
-- y "enviado_en", del último: desde este corre el plazo de 30 días.
--
-- Es la única tabla con datos de personas en que la aplicación puede borrar (DELETE, limitado
-- por RLS a su gimnasio): son datos de paso que no deben quedar guardados al aprobarlos o
-- descartarlos.
-- ---------------------------------------------------------------------------
CREATE TABLE "envios_datos" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "rut" VARCHAR(10) NOT NULL,
  "nombre" VARCHAR(80) NOT NULL,
  "apellido" VARCHAR(80) NOT NULL,
  "telefono" VARCHAR(16) NOT NULL,
  "email" VARCHAR(254),
  "acepta_whatsapp" BOOLEAN NOT NULL,
  "acepta_correo" BOOLEAN NOT NULL,
  "veces" INTEGER NOT NULL DEFAULT 1,
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "enviado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "envios_datos_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "envios_datos_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "envios_datos_rut_check" CHECK ("rut" ~ '^[1-9][0-9]{0,7}-[0-9K]$'),
  CONSTRAINT "envios_datos_nombre_check"
    CHECK (btrim("nombre") <> '' AND btrim("apellido") <> ''),
  CONSTRAINT "envios_datos_telefono_check" CHECK ("telefono" ~ '^\+569[0-9]{8}$'),
  CONSTRAINT "envios_datos_email_check"
    CHECK ("email" IS NULL OR ("email" = lower(btrim("email")) AND "email" <> '')),
  CONSTRAINT "envios_datos_correo_check" CHECK (NOT "acepta_correo" OR "email" IS NOT NULL),
  CONSTRAINT "envios_datos_veces_check" CHECK ("veces" >= 1)
);
CREATE UNIQUE INDEX "envios_datos_gimnasio_id_rut_key" ON "envios_datos" ("gimnasio_id", "rut");

ALTER TABLE "envios_datos" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "envios_datos_aislamiento" ON "envios_datos"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT, DELETE ON "envios_datos" TO corexa_aplicacion;
GRANT UPDATE ("nombre", "apellido", "telefono", "email", "acepta_whatsapp", "acepta_correo",
  "veces", "enviado_en") ON "envios_datos" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- La página del QR no tiene sesión: antes de fijar el contexto solo se puede saber a qué
-- gimnasio pertenece su código, y solo con el código y el gimnasio activos y la función
-- encendida.
-- ---------------------------------------------------------------------------
CREATE FUNCTION codigo_datos_por_codigo(p_codigo text)
RETURNS TABLE (id uuid, gimnasio_id uuid, creado_por uuid, gimnasio text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.id, c.gimnasio_id, c.creado_por, g.nombre::text
  FROM public.codigos_datos c
  JOIN public.gimnasios g ON g.id = c.gimnasio_id
  WHERE c.codigo = p_codigo AND c.desactivado_en IS NULL AND g.activo AND g.actualizar_datos
$$;
REVOKE ALL ON FUNCTION codigo_datos_por_codigo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION codigo_datos_por_codigo(text) TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Purga de los envíos que nadie revisó: la ejecutan la tarea programada y el servidor, sin
-- contexto de gimnasio. Deja una huella sin datos personales.
-- ---------------------------------------------------------------------------
CREATE FUNCTION purgar_envios_datos() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_n integer;
BEGIN
  WITH borrados AS (
    -- Vence una hora antes: el servidor purga cada hora y el plazo es "a lo más 30 días".
    DELETE FROM public.envios_datos
    WHERE enviado_en <= now() - (interval '30 days' - interval '1 hour')
    RETURNING gimnasio_id, id
  ), huellas AS (
    INSERT INTO public.auditoria (gimnasio_id, usuario_id, accion, entidad, entidad_id)
    SELECT gimnasio_id, NULL, 'datos_socio.purgar', 'envio_datos', id
    FROM borrados
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_n FROM huellas;
  RETURN v_n;
END
$$;
REVOKE ALL ON FUNCTION purgar_envios_datos() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purgar_envios_datos() TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Para saber si un envío es de un socio: sin mayúsculas, tildes ni espacios repetidos, como
-- normalizarNombre() en packages/shared.
-- ---------------------------------------------------------------------------
CREATE FUNCTION _nombre_comparable(p_texto text) RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT btrim(regexp_replace(
    lower(regexp_replace(normalize(p_texto, NFD), '[\u0300-\u036F]', '', 'g')), '\s+', ' ', 'g'))
$$;
REVOKE ALL ON FUNCTION _nombre_comparable(text) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Eliminar los datos de un socio: es la función vigente (20261226000000) más el borrado de sus
-- envíos. CREATE OR REPLACE conserva sus permisos.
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

  -- Los contactos de rescate se borran en los dos casos y no cuentan como historial. No van a la
  -- papelera: restaurar al socio no los recupera.
  DELETE FROM public.contactos_rescate WHERE gimnasio_id = v_g AND socio_id = p_socio;

  -- Lo que envió y nadie ha revisado, por su RUT o por su teléfono y nombre (el apellido se
  -- compara solo si la ficha lo tiene). Sin teléfono en la ficha, solo por RUT. Se borra en los
  -- dos casos, no cuenta como historial y no va a la papelera. v_s: los datos de antes.
  DELETE FROM public.envios_datos
   WHERE gimnasio_id = v_g
     AND (rut = v_s.rut
       OR (telefono = v_s.telefono
         AND public._nombre_comparable(nombre) = public._nombre_comparable(v_s.nombre)
         AND (v_s.apellido = ''
           OR public._nombre_comparable(apellido) = public._nombre_comparable(v_s.apellido))));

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
-- Eliminar un gimnasio vacío: es la función vigente (20261226000000) con esos borrados más.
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
  IF EXISTS (SELECT 1 FROM public.cobros_corexa WHERE gimnasio_id = v_gimnasio) THEN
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
  DELETE FROM public.avisos_corexa WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.suscripciones_push WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.solicitudes_aprobacion WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.contactos_rescate WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.codigos_datos WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.envios_datos WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.usuarios WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.gimnasios WHERE id = v_gimnasio;
  RETURN 'eliminado';
END
$$;
