-- ===========================================================================
-- WhatsApp automático (diseño 2026-12-25): la cuenta de Meta de cada gimnasio, los mensajes que
-- COREXA crea en ella y lo que Meta avisa de cada envío. Las conversaciones no se guardan.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- La función del plan comercial.
-- ---------------------------------------------------------------------------
ALTER TABLE "planes_comerciales" DROP CONSTRAINT "planes_comerciales_funciones_check";
ALTER TABLE "planes_comerciales"
  ADD CONSTRAINT "planes_comerciales_funciones_check" CHECK (
    "funciones" <@ ARRAY['cobro_en_linea', 'cobro_automatico', 'whatsapp_automatico']::text[]
  );

-- ---------------------------------------------------------------------------
-- La cuenta de WhatsApp de cada gimnasio. La fila se crea al pedir la conexión (solo con el
-- state) y al desconectar la clave y el PIN vuelven a quedar nulos. Son texto ya cifrado por la
-- aplicación: la base nunca los ve en claro. "Conectada" es conectada_en sin desconectada_en.
-- ---------------------------------------------------------------------------
CREATE TABLE "cuentas_whatsapp" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "waba_id" VARCHAR(30),
  "phone_number_id" VARCHAR(30),
  -- Los que tuvo antes: una BAJA que llegue a uno de ellos todavía vale.
  "numeros_anteriores" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "numero_visible" VARCHAR(30),
  "token_cifrado" TEXT,
  "pin_cifrado" TEXT,
  "encendida" BOOLEAN NOT NULL DEFAULT false,
  -- Un código corto, nunca el texto de Meta.
  "problema" VARCHAR(40),
  "problema_desde" TIMESTAMPTZ(6),
  "prueba_enviada_en" TIMESTAMPTZ(6),
  "prueba_entregada_en" TIMESTAMPTZ(6),
  "conectada_por" UUID,
  "conectada_en" TIMESTAMPTZ(6),
  "desconectada_en" TIMESTAMPTZ(6),
  -- La conexión en curso: hash del nonce del state y hasta cuándo sirve.
  "state_hash" VARCHAR(64),
  "state_expira_en" TIMESTAMPTZ(6),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cuentas_whatsapp_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "cuentas_whatsapp_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cuentas_whatsapp_conectada_por_fkey" FOREIGN KEY ("conectada_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cuentas_whatsapp_conectada_check" CHECK (
    "conectada_en" IS NULL OR "desconectada_en" IS NOT NULL
    OR ("waba_id" IS NOT NULL AND "phone_number_id" IS NOT NULL AND "token_cifrado" IS NOT NULL)
  ),
  -- Solo se envía con la cuenta conectada y una prueba que llegó.
  CONSTRAINT "cuentas_whatsapp_encendida_check" CHECK (
    NOT "encendida"
    OR ("conectada_en" IS NOT NULL AND "desconectada_en" IS NULL
        AND "phone_number_id" IS NOT NULL AND "token_cifrado" IS NOT NULL
        AND "prueba_entregada_en" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "cuentas_whatsapp_gimnasio_id_key" ON "cuentas_whatsapp" ("gimnasio_id");
-- Un número sirve a un solo gimnasio conectado. La cuenta de Meta sí puede repetirse.
CREATE UNIQUE INDEX "cuentas_whatsapp_phone_number_id_key"
  ON "cuentas_whatsapp" ("phone_number_id")
  WHERE "conectada_en" IS NOT NULL AND "desconectada_en" IS NULL;
CREATE INDEX "cuentas_whatsapp_waba_id_idx" ON "cuentas_whatsapp" ("waba_id")
  WHERE "conectada_en" IS NOT NULL AND "desconectada_en" IS NULL;

ALTER TABLE "cuentas_whatsapp" ENABLE ROW LEVEL SECURITY;
-- El usuario tiene que ser del mismo gimnasio: la llave foránea sola no lo comprueba.
CREATE POLICY "cuentas_whatsapp_aislamiento" ON "cuentas_whatsapp"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK (
    "gimnasio_id" = app_gimnasio_id()
    AND (
      "conectada_por" IS NULL
      OR EXISTS (
        SELECT 1 FROM "usuarios" u
        WHERE u."id" = "cuentas_whatsapp"."conectada_por"
          AND u."gimnasio_id" = "cuentas_whatsapp"."gimnasio_id"
      )
    )
  );
GRANT SELECT, INSERT ON "cuentas_whatsapp" TO corexa_aplicacion;
GRANT UPDATE ("waba_id", "phone_number_id", "numeros_anteriores", "numero_visible",
              "token_cifrado", "pin_cifrado",
              "encendida", "problema", "problema_desde", "prueba_enviada_en",
              "prueba_entregada_en", "conectada_por", "conectada_en", "desconectada_en",
              "state_hash", "state_expira_en", "actualizado_en")
  ON "cuentas_whatsapp" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Un número que conecta un gimnasio deja de ser de quienes lo tuvieron antes: así una BAJA que
-- llegue a él solo puede alcanzar al último que lo conectó. Es un trigger porque la aplicación
-- no ve las filas de otros gimnasios.
-- ---------------------------------------------------------------------------
CREATE FUNCTION soltar_numero_whatsapp() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.cuentas_whatsapp
     SET numeros_anteriores = array_remove(numeros_anteriores, NEW.phone_number_id::text)
   WHERE id <> NEW.id AND NEW.phone_number_id::text = ANY (numeros_anteriores);
  UPDATE public.cuentas_whatsapp
     SET phone_number_id = NULL
   WHERE id <> NEW.id AND phone_number_id = NEW.phone_number_id;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION soltar_numero_whatsapp() FROM PUBLIC;
CREATE TRIGGER "cuentas_whatsapp_soltar_numero"
  AFTER INSERT OR UPDATE OF "phone_number_id", "conectada_en", "desconectada_en"
  ON "cuentas_whatsapp"
  FOR EACH ROW
  WHEN (NEW."conectada_en" IS NOT NULL AND NEW."desconectada_en" IS NULL)
  EXECUTE FUNCTION soltar_numero_whatsapp();

-- ---------------------------------------------------------------------------
-- Los mensajes que COREXA crea en la cuenta del gimnasio y Meta revisa.
-- ---------------------------------------------------------------------------
CREATE TABLE "mensajes_whatsapp" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "nombre" VARCHAR(80) NOT NULL,
  "meta_id" VARCHAR(40),
  "categoria" VARCHAR(20),
  "estado" VARCHAR(14) NOT NULL DEFAULT 'pendiente',
  "motivo" VARCHAR(80),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mensajes_whatsapp_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mensajes_whatsapp_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mensajes_whatsapp_estado_check" CHECK (
    "estado" IN ('pendiente', 'aprobado', 'rechazado', 'pausado', 'deshabilitado')
  )
);
CREATE UNIQUE INDEX "mensajes_whatsapp_gimnasio_id_nombre_key"
  ON "mensajes_whatsapp" ("gimnasio_id", "nombre");

ALTER TABLE "mensajes_whatsapp" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "mensajes_whatsapp_aislamiento" ON "mensajes_whatsapp"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "mensajes_whatsapp" TO corexa_aplicacion;
GRANT UPDATE ("meta_id", "categoria", "estado", "motivo", "actualizado_en")
  ON "mensajes_whatsapp" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Lo que Meta avisa después de recibir un envío. No se guarda si el socio lo leyó.
-- ---------------------------------------------------------------------------
ALTER TABLE "recordatorios"
  ADD COLUMN "entregado_en" TIMESTAMPTZ(6),
  ADD COLUMN "fallo_entrega" VARCHAR(40);
GRANT UPDATE ("entregado_en", "fallo_entrega") ON "recordatorios" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Los avisos de Meta no tienen sesión: antes de fijar el contexto solo se puede saber a qué
-- gimnasios pertenece un número o una cuenta. Solo conectadas y de gimnasios activos; la
-- condición es la de los índices parciales, para que los usen.
-- ---------------------------------------------------------------------------
CREATE FUNCTION gimnasio_por_numero_whatsapp(p_phone_number_id text)
RETURNS TABLE (gimnasio_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.gimnasio_id
  FROM public.cuentas_whatsapp c
  JOIN public.gimnasios g ON g.id = c.gimnasio_id
  WHERE c.phone_number_id = p_phone_number_id
    AND c.conectada_en IS NOT NULL AND c.desconectada_en IS NULL AND g.activo
$$;
REVOKE ALL ON FUNCTION gimnasio_por_numero_whatsapp(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gimnasio_por_numero_whatsapp(text) TO corexa_aplicacion;

CREATE FUNCTION gimnasios_por_cuenta_whatsapp(p_waba_id text)
RETURNS TABLE (gimnasio_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.gimnasio_id
  FROM public.cuentas_whatsapp c
  JOIN public.gimnasios g ON g.id = c.gimnasio_id
  WHERE c.waba_id = p_waba_id
    AND c.conectada_en IS NOT NULL AND c.desconectada_en IS NULL AND g.activo
$$;
REVOKE ALL ON FUNCTION gimnasios_por_cuenta_whatsapp(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gimnasios_por_cuenta_whatsapp(text) TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Una BAJA no se pierde: vale también con el gimnasio suspendido o desconectado, y si llega a un
-- número que tuvo antes. Devuelve un solo gimnasio: el que lo tiene conectado o, si ninguno, el
-- que lo tuvo más recientemente.
-- ---------------------------------------------------------------------------
CREATE FUNCTION gimnasio_para_baja_whatsapp(p_phone_number_id text)
RETURNS TABLE (gimnasio_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.gimnasio_id
  FROM public.cuentas_whatsapp c
  WHERE (c.phone_number_id = p_phone_number_id
      OR p_phone_number_id = ANY (c.numeros_anteriores))
    AND c.conectada_en IS NOT NULL
  ORDER BY (c.phone_number_id = p_phone_number_id AND c.desconectada_en IS NULL) DESC NULLS LAST,
           coalesce(c.desconectada_en, c.conectada_en) DESC
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION gimnasio_para_baja_whatsapp(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gimnasio_para_baja_whatsapp(text) TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Cuándo pidió BAJA: desde entonces el permiso no vuelve sin que el socio lo pida.
-- ---------------------------------------------------------------------------
ALTER TABLE "socios" ADD COLUMN "whatsapp_baja_en" TIMESTAMPTZ(6);
GRANT UPDATE ("whatsapp_baja_en") ON "socios" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Eliminar un gimnasio vacío: es la función vigente (20261227000000) con esos borrados más.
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
  DELETE FROM public.mensajes_whatsapp WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.cuentas_whatsapp WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.usuarios WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.gimnasios WHERE id = v_gimnasio;
  RETURN 'eliminado';
END
$$;

-- ---------------------------------------------------------------------------
-- Eliminar los datos de un socio: es la función vigente (20261227000000) y borra además el id
-- del mensaje de Meta de sus avisos.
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
      -- El id de Meta lleva el teléfono codificado.
      || public._socio_redactar('recordatorios', 'proveedor_mensaje_id', 'NULL', v_rec)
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
