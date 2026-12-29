-- ===========================================================================
-- Activar la tablet de entrada con un código de un solo uso (diseño 2026-12-29). Hay uno por
-- gimnasio: crear otro lo reemplaza. En la base va solo su hash.
--
-- A diferencia del resto del esquema, sus llaves borran en CASCADA: es un dato de 10 minutos y
-- no debe impedir eliminar un gimnasio vacío ni una cuenta sin actividad. La aplicación sigue
-- sin permiso de borrar.
-- ===========================================================================
CREATE TABLE "activaciones_tablet" (
  "gimnasio_id" UUID NOT NULL,
  "nombre" VARCHAR(60) NOT NULL,
  "codigo_hash" CHAR(64) NOT NULL,
  "creado_por" UUID NOT NULL,
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "vence_en" TIMESTAMPTZ(6) NOT NULL,
  "usado_en" TIMESTAMPTZ(6),
  CONSTRAINT "activaciones_tablet_pkey" PRIMARY KEY ("gimnasio_id"),
  CONSTRAINT "activaciones_tablet_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "activaciones_tablet_creado_por_fkey" FOREIGN KEY ("creado_por")
    REFERENCES "usuarios" ("id") ON DELETE CASCADE ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "activaciones_tablet_codigo_hash_key" ON "activaciones_tablet" ("codigo_hash");

ALTER TABLE "activaciones_tablet" ENABLE ROW LEVEL SECURITY;
-- El usuario tiene que ser del mismo gimnasio: la llave foránea sola no lo comprueba.
CREATE POLICY "activaciones_tablet_aislamiento" ON "activaciones_tablet"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK (
    "gimnasio_id" = app_gimnasio_id()
    AND EXISTS (
      SELECT 1 FROM "usuarios" u
      WHERE u."id" = "activaciones_tablet"."creado_por"
        AND u."gimnasio_id" = "activaciones_tablet"."gimnasio_id"
    )
  );
GRANT SELECT, INSERT ON "activaciones_tablet" TO corexa_aplicacion;
GRANT UPDATE ("nombre", "codigo_hash", "creado_por", "creado_en", "vence_en", "usado_en")
  ON "activaciones_tablet" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- La tablet sin activar no tiene sesión: antes de fijar el contexto solo se puede saber a qué
-- gimnasio pertenece un código, y solo si no se usó ni venció y el gimnasio y su autor siguen
-- activos.
-- ---------------------------------------------------------------------------
CREATE FUNCTION activacion_por_codigo(p_hash text)
RETURNS TABLE (gimnasio_id uuid, creado_por uuid, nombre text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT a.gimnasio_id, a.creado_por, a.nombre::text
  FROM public.activaciones_tablet a
  JOIN public.gimnasios g ON g.id = a.gimnasio_id
  JOIN public.usuarios u ON u.id = a.creado_por
  WHERE a.codigo_hash = p_hash::char(64) AND a.usado_en IS NULL AND a.vence_en > now()
    AND g.activo AND u.activo
$$;
REVOKE ALL ON FUNCTION activacion_por_codigo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION activacion_por_codigo(text) TO corexa_aplicacion;
