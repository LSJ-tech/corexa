-- ===========================================================================
-- RUT pendiente en la importación de socios. Diseño 2026-12-06.
--
-- Un socio importado sin RUT recibe uno provisorio: 8 dígitos que empiezan con 8 y un dígito
-- verificador incorrecto a propósito, así que no coincide con el RUT válido de ninguna persona
-- ni con el de reemplazo de los eliminados (que empieza con 9). Nunca sale de la base: la API
-- entrega rut nulo mientras `rut_pendiente` sea verdadero.
-- ===========================================================================

-- Módulo 11. La usan el CHECK (un pendiente nunca tiene un RUT válido) y el generador.
CREATE FUNCTION digito_verificador_rut(p_cuerpo text) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT
SET search_path = pg_catalog
AS $$
DECLARE
  v_suma integer := 0;
  v_factor integer := 2;
  v_resto integer;
BEGIN
  FOR i IN REVERSE length(p_cuerpo)..1 LOOP
    v_suma := v_suma + substr(p_cuerpo, i, 1)::integer * v_factor;
    v_factor := CASE WHEN v_factor = 7 THEN 2 ELSE v_factor + 1 END;
  END LOOP;
  v_resto := 11 - (v_suma % 11);
  RETURN CASE v_resto WHEN 11 THEN '0' WHEN 10 THEN 'K' ELSE v_resto::text END;
END
$$;

ALTER TABLE "socios" ADD COLUMN "rut_pendiente" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "socios" ADD CONSTRAINT "socios_rut_pendiente_check"
  CHECK (NOT "rut_pendiente" OR (
    "rut" ~ '^8[0-9]{7}-[0-9K]$' AND right("rut", 1) <> digito_verificador_rut(left("rut", 8))
  ));
GRANT UPDATE ("rut_pendiente") ON "socios" TO corexa_aplicacion;

CREATE SEQUENCE socios_rut_pendiente_seq MINVALUE 1 MAXVALUE 9999999;

CREATE FUNCTION generar_ruts_pendientes(p_cantidad integer) RETURNS text[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_ruts text[] := '{}';
  v_cuerpo text;
BEGIN
  IF p_cantidad IS NULL OR p_cantidad < 1 OR p_cantidad > 2000 THEN
    RAISE EXCEPTION 'la cantidad de RUT provisorios debe estar entre 1 y 2000'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  FOR n IN 1..p_cantidad LOOP
    v_cuerpo := '8' || lpad(nextval('public.socios_rut_pendiente_seq')::text, 7, '0');
    v_ruts := v_ruts || (v_cuerpo || '-' ||
      CASE WHEN public.digito_verificador_rut(v_cuerpo) = '0' THEN '1' ELSE '0' END);
  END LOOP;
  RETURN v_ruts;
END
$$;

REVOKE ALL ON FUNCTION generar_ruts_pendientes(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION generar_ruts_pendientes(integer) TO corexa_aplicacion;

-- Las dos funciones siguientes son las vigentes (eliminar: 20261211000001; restaurar:
-- 20261207000000) con `rut_pendiente` agregado. CREATE OR REPLACE conserva sus permisos.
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
  v_tiene_historial := cardinality(v_pag) > 0 OR cardinality(v_asi) > 0;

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
      || public._socio_redactar('recordatorios', 'error', 'NULL', v_rec);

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
          'codigo_acceso_creado_en', now(), 'codigo_acceso_enviado_en', null))).*;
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

  DELETE FROM public.socios_papelera WHERE id = p_papelera;
  INSERT INTO public.auditoria (gimnasio_id, usuario_id, accion, entidad, entidad_id, datos)
  VALUES (v_p.gimnasio_id, NULL, 'socio.restaurado', 'socio', v_p.socio_id,
          jsonb_build_object('socioId', v_p.socio_id));
  RETURN 'restaurado';
END
$$;
