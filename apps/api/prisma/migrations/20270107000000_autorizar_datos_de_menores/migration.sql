-- ===========================================================================
-- El adulto autoriza los datos de un menor (diseño 2026-12-31): cada petición es una fila ligada
-- al envío de "Actualiza tus datos". Al aprobarlo, la fila pasa al socio y queda como
-- constancia: desde entonces la aplicación no la puede cambiar ni borrar.
-- ===========================================================================

-- Para que la llave compuesta impida cruzar gimnasios.
CREATE UNIQUE INDEX "envios_datos_gimnasio_id_id_key" ON "envios_datos" ("gimnasio_id", "id");

CREATE TABLE "autorizaciones" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "envio_id" UUID,
  "socio_id" UUID,
  -- El del enlace `/firmar/<código>`; es secreto.
  "codigo" CHAR(22) NOT NULL DEFAULT generar_codigo_acceso(),
  "adulto_nombre" VARCHAR(160) NOT NULL,
  "adulto_correo" VARCHAR(254) NOT NULL,
  "adulto_rut" VARCHAR(12),
  -- El del menor, si lo escribió: solo un dato de contacto, no se le envía nada.
  "menor_correo" VARCHAR(254),
  "relacion" VARCHAR(5) NOT NULL,
  "estado" VARCHAR(10) NOT NULL DEFAULT 'pendiente',
  "via" VARCHAR(9),
  "registrada_por" UUID,
  "version_texto" VARCHAR(10),
  "texto" TEXT,
  "rut_equivocados" SMALLINT NOT NULL DEFAULT 0,
  "expira_en" TIMESTAMPTZ(6) NOT NULL,
  "correo_enviado_en" TIMESTAMPTZ(6),
  "respondida_en" TIMESTAMPTZ(6),
  -- Solo con los datos del socio eliminados: hasta cuándo se guarda la constancia.
  "conservar_hasta" TIMESTAMPTZ(6),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "autorizaciones_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "autorizaciones_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "autorizaciones_gimnasio_id_envio_id_fkey" FOREIGN KEY ("gimnasio_id", "envio_id")
    REFERENCES "envios_datos" ("gimnasio_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "autorizaciones_gimnasio_id_socio_id_fkey" FOREIGN KEY ("gimnasio_id", "socio_id")
    REFERENCES "socios" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "autorizaciones_registrada_por_fkey" FOREIGN KEY ("registrada_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "autorizaciones_codigo_check" CHECK ("codigo" ~ '^[A-Za-z0-9_-]{22}$'),
  CONSTRAINT "autorizaciones_adulto_check"
    CHECK (btrim("adulto_nombre") <> '' AND "adulto_correo" = lower(btrim("adulto_correo"))
      AND "adulto_correo" <> ''),
  CONSTRAINT "autorizaciones_menor_correo_check"
    CHECK ("menor_correo" = lower(btrim("menor_correo")) AND "menor_correo" <> ''),
  CONSTRAINT "autorizaciones_adulto_rut_check"
    CHECK ("adulto_rut" IS NULL OR "adulto_rut" ~ '^[1-9][0-9]{0,8}-[0-9K]$'),
  CONSTRAINT "autorizaciones_relacion_check" CHECK ("relacion" IN ('mama', 'papa', 'tutor')),
  CONSTRAINT "autorizaciones_estado_check"
    CHECK ("estado" IN ('pendiente', 'aceptada', 'rechazada')),
  CONSTRAINT "autorizaciones_via_check" CHECK ("via" IN ('enlace', 'recepcion')),
  CONSTRAINT "autorizaciones_registrada_por_check"
    CHECK (("via" IS NOT DISTINCT FROM 'recepcion') = ("registrada_por" IS NOT NULL)),
  CONSTRAINT "autorizaciones_rut_equivocados_check" CHECK ("rut_equivocados" BETWEEN 0 AND 5),
  -- Es de un envío o de un socio, y a un socio solo pasa lo aceptado.
  CONSTRAINT "autorizaciones_destino_check" CHECK (("envio_id" IS NULL) <> ("socio_id" IS NULL)),
  CONSTRAINT "autorizaciones_socio_check" CHECK ("socio_id" IS NULL OR "estado" = 'aceptada'),
  CONSTRAINT "autorizaciones_aceptada_check"
    CHECK ("estado" <> 'aceptada' OR ("adulto_rut" IS NOT NULL AND "via" IS NOT NULL
      AND "texto" IS NOT NULL AND "version_texto" IS NOT NULL AND "respondida_en" IS NOT NULL))
);
CREATE UNIQUE INDEX "autorizaciones_envio_id_key" ON "autorizaciones" ("envio_id");
CREATE UNIQUE INDEX "autorizaciones_codigo_key" ON "autorizaciones" ("codigo");
CREATE INDEX "autorizaciones_gimnasio_id_socio_id_idx"
  ON "autorizaciones" ("gimnasio_id", "socio_id");

ALTER TABLE "autorizaciones" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "autorizaciones_lectura" ON "autorizaciones" FOR SELECT TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id());
-- Nace siempre de un envío; a un socio solo llega después, al aprobarlo.
CREATE POLICY "autorizaciones_alta" ON "autorizaciones" FOR INSERT TO corexa_aplicacion
  WITH CHECK (
    "gimnasio_id" = app_gimnasio_id()
    AND "socio_id" IS NULL
    AND "registrada_por" IS NULL
  );
-- Con socio ya es constancia: no se cambia ni se borra. Quien la registró en recepción tiene que
-- ser del gimnasio: la llave foránea sola no lo comprueba.
CREATE POLICY "autorizaciones_cambios" ON "autorizaciones" FOR UPDATE TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id() AND "socio_id" IS NULL)
  WITH CHECK (
    "gimnasio_id" = app_gimnasio_id()
    AND (
      "registrada_por" IS NULL
      OR EXISTS (
        SELECT 1 FROM "usuarios" u
        WHERE u."id" = "autorizaciones"."registrada_por"
          AND u."gimnasio_id" = "autorizaciones"."gimnasio_id"
      )
    )
  );
CREATE POLICY "autorizaciones_borrado" ON "autorizaciones" FOR DELETE TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id() AND "socio_id" IS NULL);
GRANT SELECT, INSERT, DELETE ON "autorizaciones" TO corexa_aplicacion;
GRANT UPDATE ("envio_id", "socio_id", "codigo", "adulto_nombre", "adulto_correo", "adulto_rut",
  "relacion", "estado", "via", "registrada_por", "version_texto", "texto", "rut_equivocados",
  "expira_en", "correo_enviado_en", "respondida_en") ON "autorizaciones" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- La página del adulto no tiene sesión: antes de fijar el contexto solo se puede saber a qué
-- gimnasio pertenece su código, y solo mientras se puede responder.
-- ---------------------------------------------------------------------------
CREATE FUNCTION autorizacion_por_codigo(p_codigo text)
RETURNS TABLE (id uuid, gimnasio_id uuid, gimnasio text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT a.id, a.gimnasio_id, g.nombre::text
  FROM public.autorizaciones a
  JOIN public.gimnasios g ON g.id = a.gimnasio_id
  WHERE a.codigo = p_codigo AND a.envio_id IS NOT NULL AND a.estado = 'pendiente'
    AND a.expira_en > now() AND a.rut_equivocados < 5
    AND g.activo AND g.actualizar_datos
$$;
REVOKE ALL ON FUNCTION autorizacion_por_codigo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION autorizacion_por_codigo(text) TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Purga de las constancias de socios eliminados que ya cumplieron su plazo. Deja una huella sin
-- datos personales.
-- ---------------------------------------------------------------------------
CREATE FUNCTION purgar_autorizaciones() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_n integer;
BEGIN
  WITH borradas AS (
    DELETE FROM public.autorizaciones
    WHERE conservar_hasta <= now()
    RETURNING gimnasio_id, id
  ), huellas AS (
    INSERT INTO public.auditoria (gimnasio_id, usuario_id, accion, entidad, entidad_id)
    SELECT gimnasio_id, NULL, 'autorizacion.purgar', 'autorizacion', id
    FROM borradas
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_n FROM huellas;
  RETURN v_n;
END
$$;
REVOKE ALL ON FUNCTION purgar_autorizaciones() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purgar_autorizaciones() TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Eliminar los datos de un socio: es la función vigente (20270106000000); ahora sus
-- autorizaciones cuentan como historial y quedan con plazo. CREATE OR REPLACE conserva sus
-- permisos.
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
  v_aju uuid[];
  v_aut uuid[];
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
  v_aju := ARRAY(SELECT id FROM public.ajustes_vencimiento WHERE membresia_id = ANY(v_mem));
  v_aut := ARRAY(SELECT id FROM public.autorizaciones WHERE socio_id = p_socio);
  -- Un socio con enlace de pago que ya abrió un cobro, o que tiene una suscripción de cobro
  -- automático, también cuenta como con historial: cobro y suscripción apuntan a su membresía y a
  -- su enlace, y esas filas no se borran. Tampoco los cambios de vencimiento: son el registro
  -- de lo que se dejó de cobrar. Ni las autorizaciones de un adulto: son la constancia de quién
  -- permitió guardar los datos de un menor.
  v_tiene_historial := cardinality(v_pag) > 0 OR cardinality(v_asi) > 0
    OR cardinality(v_cob) > 0 OR cardinality(v_sus) > 0 OR cardinality(v_aju) > 0 OR cardinality(v_aut) > 0;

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
      || public._socio_redactar('ajustes_vencimiento', 'motivo', '''(eliminado)''', v_aju)
      || public._socio_redactar('recordatorios', 'error', 'NULL', v_rec)
      -- El id de Meta lleva el teléfono codificado.
      || public._socio_redactar('recordatorios', 'proveedor_mensaje_id', 'NULL', v_rec)
      -- La nota de quien resolvió un cobro en línea. El motivo es un texto fijo y se conserva.
      || public._socio_redactar('cobros_en_linea', 'nota', '''(eliminado)''', v_cob)
      -- El correo del pagador de sus suscripciones de cobro automático (vacío, no nulo).
      || public._socio_redactar('suscripciones_cobro', 'correo_pagador', '''''', v_sus)
      || public._socio_redactar('autorizaciones', 'menor_correo', 'NULL', v_aut);

    -- Sus suscripciones se cancelan y quedan marcadas como desalineadas: la tarea de
    -- sincronización las cancela en Mercado Pago (aquí no se llama a nadie fuera de la base). Una
    -- que ya estaba cancelada conserva su marca, que puede o no estar pendiente de sincronizar.
    UPDATE public.suscripciones_cobro
    SET estado = 'cancelada', desalineada = true, motivo_cancelacion = 'socio_eliminado',
        cancelada_en = now(), actualizado_en = now()
    WHERE id = ANY(v_sus) AND estado <> 'cancelada';

    -- La constancia de la autorización se conserva 5 años más; después la borra la purga.
    UPDATE public.autorizaciones SET conservar_hasta = now() + interval '5 years'
    WHERE id = ANY(v_aut);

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
-- Restaurar es la función vigente (20270101000000); además devuelve la constancia a sin plazo.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION restaurar_socio(p_papelera uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_p public.socios_papelera%ROWTYPE;
  v_s public.socios%ROWTYPE;
  v_e jsonb;
BEGIN
  SELECT * INTO v_p FROM public.socios_papelera WHERE id = p_papelera FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'no_existe';
  END IF;

  v_s := jsonb_populate_record(NULL::public.socios, v_p.socio);
  IF EXISTS (
    SELECT 1 FROM public.socios
    WHERE gimnasio_id = v_p.gimnasio_id AND rut = v_s.rut AND id <> v_p.socio_id
  ) THEN
    RETURN 'rut_ocupado';
  END IF;

  IF v_p.tipo = 'anonimizado' THEN
    UPDATE public.socios
    SET rut = v_s.rut, rut_pendiente = coalesce(v_s.rut_pendiente, false), nombre = v_s.nombre, apellido = v_s.apellido, telefono = v_s.telefono,
        email = v_s.email, fecha_nacimiento = v_s.fecha_nacimiento,
        fecha_ingreso = v_s.fecha_ingreso, sexo = v_s.sexo,
        acepta_whatsapp = v_s.acepta_whatsapp, acepta_whatsapp_en = v_s.acepta_whatsapp_en,
        acepta_correo = v_s.acepta_correo, acepta_correo_en = v_s.acepta_correo_en,
        codigo_acceso = public.generar_codigo_acceso(), codigo_acceso_creado_en = now(),
        codigo_acceso_enviado_en = NULL,
        codigo_carnet = public.generar_codigo_acceso(), carnet_enviado_en = NULL,
        activo = false, eliminado_en = NULL, actualizado_en = now()
    WHERE id = v_p.socio_id;
  ELSE
    INSERT INTO public.socios
      SELECT (jsonb_populate_record(
        NULL::public.socios,
        v_p.socio || jsonb_build_object(
          'activo', false, 'eliminado_en', null,
          'rut_pendiente', coalesce((v_p.socio ->> 'rut_pendiente')::boolean, false),
          'codigo_acceso', public.generar_codigo_acceso(),
          'codigo_acceso_creado_en', now(), 'codigo_acceso_enviado_en', null,
          'codigo_carnet', public.generar_codigo_acceso(), 'carnet_enviado_en', null,
          'codigo_avisos',
          coalesce(v_p.socio ->> 'codigo_avisos', public.generar_codigo_acceso())))).*;
    INSERT INTO public.membresias
      SELECT * FROM jsonb_populate_recordset(NULL::public.membresias, v_p.membresias);
    INSERT INTO public.recordatorios
      SELECT * FROM jsonb_populate_recordset(NULL::public.recordatorios, v_p.recordatorios);
  END IF;

  -- Los textos libres y la auditoría vuelven a como estaban.
  FOR v_e IN SELECT * FROM jsonb_array_elements(v_p.redactados) LOOP
    IF v_e ->> 'c' = 'estado' THEN
      EXECUTE 'UPDATE public.membresias SET estado = ($1)::public.estado_membresia WHERE id = $2'
        USING v_e ->> 'v', (v_e ->> 'id')::uuid;
    ELSIF v_e ->> 'c' IN ('datos', 'detalle_errores') THEN
      EXECUTE format('UPDATE public.%I SET %I = $1 WHERE id = $2', v_e ->> 't', v_e ->> 'c')
        USING v_e -> 'v', (v_e ->> 'id')::uuid;
    ELSE
      EXECUTE format('UPDATE public.%I SET %I = $1 WHERE id = $2', v_e ->> 't', v_e ->> 'c')
        USING v_e ->> 'v', (v_e ->> 'id')::uuid;
    END IF;
  END LOOP;

  -- Con el socio de vuelta, la constancia deja de tener plazo.
  UPDATE public.autorizaciones SET conservar_hasta = NULL WHERE socio_id = v_p.socio_id;

  DELETE FROM public.socios_papelera WHERE id = p_papelera;
  INSERT INTO public.auditoria (gimnasio_id, usuario_id, accion, entidad, entidad_id, datos)
  VALUES (v_p.gimnasio_id, NULL, 'socio.restaurado', 'socio', v_p.socio_id,
          jsonb_build_object('socioId', v_p.socio_id));
  RETURN 'restaurado';
END
$$;
