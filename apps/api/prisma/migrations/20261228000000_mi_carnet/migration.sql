-- ===========================================================================
-- Mi carnet (diseño 2026-12-25): cada socio tiene un enlace personal donde ve su QR de
-- ingreso. Aquí van el interruptor por gimnasio, el código del enlace y su búsqueda.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- El interruptor nace apagado. Solo lo escribe el superadmin: la política "gimnasios_cambios"
-- (20261127000400) limita todo UPDATE de "gimnasios" a su contexto y al gimnasio fijado.
-- ---------------------------------------------------------------------------
ALTER TABLE "gimnasios" ADD COLUMN "carnet_socio" BOOLEAN NOT NULL DEFAULT false;
GRANT UPDATE ("carnet_socio") ON "gimnasios" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- El código del enlace, distinto del QR y del enlace de pago: quien fotografíe el QR no puede
-- abrir el carnet. "generar_codigo_acceso()" es volátil, así que cada socio existente recibe el
-- suyo. VARCHAR, como "codigo_acceso": con CHAR, comparar con un text no usaría el índice.
-- ---------------------------------------------------------------------------
ALTER TABLE "socios"
  ADD COLUMN "codigo_carnet" VARCHAR(22) NOT NULL DEFAULT generar_codigo_acceso(),
  ADD COLUMN "carnet_enviado_en" TIMESTAMPTZ(6);
ALTER TABLE "socios"
  ADD CONSTRAINT "socios_codigo_carnet_check" CHECK ("codigo_carnet" ~ '^[A-Za-z0-9_-]{22}$');
CREATE UNIQUE INDEX "socios_codigo_carnet_key" ON "socios" ("codigo_carnet");
GRANT UPDATE ("codigo_carnet", "carnet_enviado_en") ON "socios" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- La página del carnet no tiene sesión: antes de fijar el contexto solo se puede saber de qué
-- socio y gimnasio es el código, y solo con la función encendida, el gimnasio activo y el socio
-- sin eliminar.
-- ---------------------------------------------------------------------------
CREATE FUNCTION carnet_por_codigo(p_codigo text)
RETURNS TABLE (gimnasio_id uuid, socio_id uuid, gimnasio text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT s.gimnasio_id, s.id, g.nombre::text
  FROM public.socios s
  JOIN public.gimnasios g ON g.id = s.gimnasio_id
  WHERE s.codigo_carnet = p_codigo AND s.eliminado_en IS NULL AND g.activo AND g.carnet_socio
$$;
REVOKE ALL ON FUNCTION carnet_por_codigo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION carnet_por_codigo(text) TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Restaurar entrega un enlace nuevo, como el QR: el anterior pudo quedar guardado en un celular.
-- Vale también para la papelera guardada antes de esta migración, que no trae la columna.
-- "eliminar_datos_socio" no cambia: la búsqueda ya excluye a los eliminados.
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
          'codigo_carnet', public.generar_codigo_acceso(), 'carnet_enviado_en', null))).*;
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
