-- Términos de uso y acuerdo de tratamiento de datos (2026-12-03). El gimnasio es quien decide qué
-- hacer con los datos de sus socios (responsable) y COREXA los trata por su encargo: el
-- administrador acepta ese contrato y queda registrado qué versión aceptó, quién y cuándo.

-- ---------------------------------------------------------------------------
-- Datos de quien presta el servicio (nombre, RUT, domicilio, correo). Los edita el superadmin
-- en el panel: así se pasan a la empresa cuando se formalice, sin tocar código.
-- ---------------------------------------------------------------------------
ALTER TABLE "ajustes_plataforma" DROP CONSTRAINT "ajustes_plataforma_clave_check";
ALTER TABLE "ajustes_plataforma" ADD CONSTRAINT "ajustes_plataforma_clave_check"
  CHECK ("clave" IN ('datos_transferencia', 'datos_proveedor'));

-- ---------------------------------------------------------------------------
-- Aceptaciones. Una por gimnasio y versión. Nunca se cambian ni se borran (son la prueba de lo
-- que se aceptó); la aplicación solo puede leer e insertar.
-- ---------------------------------------------------------------------------
CREATE TABLE "aceptaciones_terminos" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "version" VARCHAR(20) NOT NULL,
  "aceptado_por" UUID NOT NULL,
  "aceptado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "aceptaciones_terminos_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "aceptaciones_terminos_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "aceptaciones_terminos_aceptado_por_fkey" FOREIGN KEY ("aceptado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "aceptaciones_terminos_gimnasio_id_version_key"
  ON "aceptaciones_terminos" ("gimnasio_id", "version");

ALTER TABLE "aceptaciones_terminos" ENABLE ROW LEVEL SECURITY;
-- Cada gimnasio ve las suyas; el superadmin, todas.
CREATE POLICY "aceptaciones_terminos_lectura" ON "aceptaciones_terminos" FOR SELECT TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id() OR app_es_superadmin());
-- Solo se acepta en nombre del propio gimnasio y a nombre de quien tiene la sesión (lo exige
-- además la API: solo su administrador, nunca el soporte del superadmin).
CREATE POLICY "aceptaciones_terminos_alta" ON "aceptaciones_terminos" FOR INSERT TO corexa_aplicacion
  WITH CHECK ("gimnasio_id" = app_gimnasio_id() AND "aceptado_por" = app_usuario_id());
GRANT SELECT, INSERT ON "aceptaciones_terminos" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Eliminar un gimnasio vacío también borra sus aceptaciones (como sus avisos de transferencia).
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

  DELETE FROM public.dispositivos_asistencia WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.carteles_asistencia WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.importaciones WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.avisos_pago_suscripcion WHERE gimnasio_id = v_gimnasio;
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
