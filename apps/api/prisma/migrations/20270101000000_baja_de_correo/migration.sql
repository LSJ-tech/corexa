-- ===========================================================================
-- Dejar de recibir correos (diseño 2026-12-28, §2): la fecha de la baja, el código del enlace,
-- la baja de quien ya había retirado su permiso y la búsqueda del enlace.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- El código del enlace de baja, distinto del QR y del carnet. "generar_codigo_acceso()" es
-- volátil, así que cada socio existente recibe el suyo. La aplicación no lo puede cambiar: un
-- enlace ya enviado tiene que seguir sirviendo.
-- ---------------------------------------------------------------------------
ALTER TABLE "socios"
  ADD COLUMN "correo_baja_en" TIMESTAMPTZ(6),
  ADD COLUMN "codigo_avisos" VARCHAR(22) NOT NULL DEFAULT generar_codigo_acceso();
ALTER TABLE "socios"
  ADD CONSTRAINT "socios_codigo_avisos_check" CHECK ("codigo_avisos" ~ '^[A-Za-z0-9_-]{22}$');
CREATE UNIQUE INDEX "socios_codigo_avisos_key" ON "socios" ("codigo_avisos");
GRANT UPDATE ("correo_baja_en") ON "socios" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Quien ya había retirado su permiso en recepción queda con la baja desde el principio: se sabe
-- por la auditoría de la edición de su ficha. Manda el último retiro, con su fecha: si en esa
-- edición se borró el correo, no fue una baja.
-- ---------------------------------------------------------------------------
-- baja inicial
UPDATE "socios" AS s
SET "correo_baja_en" = r."creado_en"
FROM (
  SELECT DISTINCT ON ("entidad_id") "entidad_id", "creado_en", "datos"
  FROM "auditoria"
  WHERE "accion" = 'socio.editar'
    AND "datos" -> 'aceptaCorreo' = '{"antes": true, "despues": false}'::jsonb
  ORDER BY "entidad_id", "creado_en" DESC
) AS r
WHERE s."id" = r."entidad_id"
  AND r."datos" -> 'email' -> 'despues' IS DISTINCT FROM 'null'::jsonb
  AND NOT s."acepta_correo"
  AND s."email" IS NOT NULL
  AND s."eliminado_en" IS NULL
  AND s."correo_baja_en" IS NULL;

ALTER TABLE "socios"
  ADD CONSTRAINT "socios_correo_baja_check"
  CHECK (NOT "acepta_correo" OR "correo_baja_en" IS NULL);

-- ---------------------------------------------------------------------------
-- La página de baja no tiene sesión: antes de fijar el contexto solo se puede saber de qué socio
-- y gimnasio es el código. Sirve con el gimnasio inactivo (la baja se acepta igual), pero no con
-- los datos del socio eliminados.
-- ---------------------------------------------------------------------------
CREATE FUNCTION socio_por_codigo_avisos(p_codigo text)
RETURNS TABLE (gimnasio_id uuid, socio_id uuid, gimnasio text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT s.gimnasio_id, s.id, g.nombre::text
  FROM public.socios s
  JOIN public.gimnasios g ON g.id = s.gimnasio_id
  WHERE s.codigo_avisos = p_codigo AND s.eliminado_en IS NULL
$$;
REVOKE ALL ON FUNCTION socio_por_codigo_avisos(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION socio_por_codigo_avisos(text) TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Restaurar completa el código que falte en la papelera guardada antes de esta migración. El
-- resto es la función vigente (20261228000000). "eliminar_datos_socio" no cambia: la búsqueda ya
-- excluye a los eliminados y la baja se conserva.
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

  DELETE FROM public.socios_papelera WHERE id = p_papelera;
  INSERT INTO public.auditoria (gimnasio_id, usuario_id, accion, entidad, entidad_id, datos)
  VALUES (v_p.gimnasio_id, NULL, 'socio.restaurado', 'socio', v_p.socio_id,
          jsonb_build_object('socioId', v_p.socio_id));
  RETURN 'restaurado';
END
$$;
