-- ===========================================================================
-- Eliminar los datos personales de un socio (Ley 21.719). Diseño 2026-12-03.
--
-- Un socio con pagos o ingresos no se puede borrar sin romper la contabilidad: queda
-- anonimizado ("Socio eliminado") y sus pagos e ingresos se conservan sin identidad. Uno sin
-- historial se borra del todo. En los dos casos los datos reales pasan a una papelera de 7 días
-- que la aplicación no puede leer: solo el rol de migraciones restaura un error.
--
-- La aplicación no tiene permiso de borrado: todo ocurre en funciones SECURITY DEFINER que
-- actúan solo sobre el gimnasio del contexto (como eliminar_gimnasio_vacio).
-- ===========================================================================

ALTER TABLE "socios" ADD COLUMN "eliminado_en" TIMESTAMPTZ(6);

-- ---------------------------------------------------------------------------
-- Papelera. Sin GRANT para la aplicación y con RLS activa sin políticas: nada la lee.
-- ---------------------------------------------------------------------------
CREATE TABLE "socios_papelera" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "socio_id" UUID NOT NULL,
  "tipo" VARCHAR(12) NOT NULL,
  "socio" JSONB NOT NULL,
  "membresias" JSONB NOT NULL DEFAULT '[]',
  "recordatorios" JSONB NOT NULL DEFAULT '[]',
  "redactados" JSONB NOT NULL DEFAULT '[]',
  "eliminado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "purgar_en" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "socios_papelera_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "socios_papelera_tipo_check" CHECK ("tipo" IN ('borrado', 'anonimizado'))
);
CREATE UNIQUE INDEX "socios_papelera_socio_id_key" ON "socios_papelera" ("socio_id");
CREATE INDEX "socios_papelera_purgar_en_idx" ON "socios_papelera" ("purgar_en");
ALTER TABLE "socios_papelera" ENABLE ROW LEVEL SECURITY;
-- Negación explícita (además de no tener GRANT): la estructura de seguridad exige políticas en
-- toda tabla con gimnasio_id, y así queda a la vista que nadie la lee ni la escribe.
CREATE POLICY "socios_papelera_nadie" ON "socios_papelera" FOR ALL TO corexa_aplicacion
  USING (false) WITH CHECK (false);

-- El RUT de reemplazo sale de esta secuencia (7 dígitos, con un 9 delante).
CREATE SEQUENCE socios_rut_eliminado_seq MINVALUE 1 MAXVALUE 9999999;

-- ---------------------------------------------------------------------------
-- Auxiliares internas (nadie más que las funciones de abajo las ejecuta).
-- ---------------------------------------------------------------------------

-- Dígito verificador incorrecto a propósito: ningún RUT válido de una persona puede chocar
-- con el de reemplazo, ni ahora ni después.
CREATE FUNCTION _socio_rut_de_reemplazo() RETURNS text
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_cuerpo text := '9' || lpad(nextval('public.socios_rut_eliminado_seq')::text, 7, '0');
  v_suma integer := 0;
  v_factor integer := 2;
  v_resto integer;
  v_dv text;
BEGIN
  FOR i IN REVERSE length(v_cuerpo)..1 LOOP
    v_suma := v_suma + substr(v_cuerpo, i, 1)::integer * v_factor;
    v_factor := CASE WHEN v_factor = 7 THEN 2 ELSE v_factor + 1 END;
  END LOOP;
  v_resto := 11 - (v_suma % 11);
  v_dv := CASE v_resto WHEN 11 THEN '0' WHEN 10 THEN 'K' ELSE v_resto::text END;
  RETURN v_cuerpo || '-' || CASE WHEN v_dv = '0' THEN '1' ELSE '0' END;
END
$$;

-- Cambia una columna de texto libre por un valor sin datos personales y devuelve lo que había,
-- como [{t, id, c, v}], para poder restaurarlo. `p_expr` es SQL fijo de este archivo, nunca
-- texto del usuario.
CREATE FUNCTION _socio_redactar(p_tabla text, p_columna text, p_expr text, p_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_resultado jsonb;
BEGIN
  EXECUTE format(
    'WITH v AS (SELECT id, %2$I AS viejo FROM public.%1$I WHERE id = ANY($1) AND %2$I IS NOT NULL),
          c AS (UPDATE public.%1$I t SET %2$I = %3$s FROM v WHERE t.id = v.id RETURNING v.id, v.viejo)
     SELECT coalesce(jsonb_agg(jsonb_build_object(''t'', %4$L, ''id'', c.id, ''c'', %5$L, ''v'', to_jsonb(c.viejo))), ''[]''::jsonb)
     FROM c',
    p_tabla, p_columna, p_expr, p_tabla, p_columna)
  INTO v_resultado USING p_ids;
  RETURN v_resultado;
END
$$;

-- ---------------------------------------------------------------------------
-- Eliminar: lo llama la API (solo el administrador) con el contexto de su gimnasio.
-- ---------------------------------------------------------------------------
CREATE FUNCTION eliminar_datos_socio(p_socio uuid) RETURNS text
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

  -- Se turna con un pago o un ingreso que se esté registrando: sin esto, su texto libre
  -- (referencia, motivo) podría confirmarse después de leerlo aquí y quedar sin redactar.
  -- Es el mismo bloqueo que toma el registro de ingresos (asistencia/servicio.ts).
  PERFORM pg_advisory_xact_lock(hashtextextended(p_socio::text, 0));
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

-- ---------------------------------------------------------------------------
-- Purga: la ejecutan la tarea programada y el servidor, sin contexto de gimnasio. Solo borra
-- lo vencido y deja una huella sin datos personales.
-- ---------------------------------------------------------------------------
CREATE FUNCTION purgar_papelera_socios() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_n integer;
BEGIN
  WITH borradas AS (
    DELETE FROM public.socios_papelera WHERE purgar_en <= now() RETURNING gimnasio_id, socio_id
  ), huellas AS (
    INSERT INTO public.auditoria (gimnasio_id, usuario_id, accion, entidad, entidad_id, datos)
    SELECT gimnasio_id, NULL, 'socio.papelera_purgada', 'socio', socio_id,
           jsonb_build_object('socioId', socio_id)
    FROM borradas
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_n FROM huellas;
  RETURN v_n;
END
$$;

-- ---------------------------------------------------------------------------
-- Restaurar: solo los desarrolladores, con el rol de migraciones (README). El socio vuelve
-- con sus datos y queda inactivo, para que el administrador lo reactive a conciencia.
-- ---------------------------------------------------------------------------
CREATE FUNCTION restaurar_socio(p_papelera uuid) RETURNS text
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
    SET rut = v_s.rut, nombre = v_s.nombre, apellido = v_s.apellido, telefono = v_s.telefono,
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

REVOKE ALL ON FUNCTION _socio_rut_de_reemplazo() FROM PUBLIC;
REVOKE ALL ON FUNCTION _socio_redactar(text, text, text, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION eliminar_datos_socio(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION purgar_papelera_socios() FROM PUBLIC;
REVOKE ALL ON FUNCTION restaurar_socio(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION eliminar_datos_socio(uuid) TO corexa_aplicacion;
GRANT EXECUTE ON FUNCTION purgar_papelera_socios() TO corexa_aplicacion;
