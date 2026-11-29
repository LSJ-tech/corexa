-- Cartel de ingreso: un QR impreso que el socio abre en su celular (diseño 2026-11-29).
-- El código va impreso, así que no es secreto. Un cartel no se borra: se desactiva.
CREATE TABLE "carteles_asistencia" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "codigo" CHAR(22) NOT NULL,
  "creado_por" UUID NOT NULL,
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "desactivado_en" TIMESTAMPTZ(6),
  "desactivado_por" UUID,
  CONSTRAINT "carteles_asistencia_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "carteles_asistencia_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "carteles_asistencia_creado_por_fkey" FOREIGN KEY ("creado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "carteles_asistencia_desactivado_por_fkey" FOREIGN KEY ("desactivado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "carteles_asistencia_codigo_check" CHECK ("codigo" ~ '^[A-Za-z0-9_-]{22}$')
);
CREATE UNIQUE INDEX "carteles_asistencia_codigo_key" ON "carteles_asistencia" ("codigo");
CREATE UNIQUE INDEX "carteles_asistencia_gimnasio_id_id_key"
  ON "carteles_asistencia" ("gimnasio_id", "id");
-- A lo sumo un cartel activo por gimnasio.
CREATE UNIQUE INDEX "carteles_asistencia_activo_key"
  ON "carteles_asistencia" ("gimnasio_id") WHERE "desactivado_en" IS NULL;

ALTER TABLE "carteles_asistencia" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "carteles_asistencia_aislamiento" ON "carteles_asistencia"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "carteles_asistencia" TO corexa_aplicacion;
GRANT UPDATE ("desactivado_en", "desactivado_por")
  ON "carteles_asistencia" TO corexa_aplicacion;

-- Los ingresos por cartel guardan con qué cartel se marcaron. No cambia ninguna fila.
ALTER TABLE "asistencias" ADD COLUMN "cartel_id" UUID;
ALTER TABLE "asistencias"
  ADD CONSTRAINT "asistencias_gimnasio_id_cartel_id_fkey" FOREIGN KEY ("gimnasio_id", "cartel_id")
    REFERENCES "carteles_asistencia" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  DROP CONSTRAINT "asistencias_origen_check",
  ADD CONSTRAINT "asistencias_origen_check" CHECK (
    ("origen" = 'tablet' AND "dispositivo_id" IS NOT NULL AND "registrado_por" IS NULL
      AND "cartel_id" IS NULL)
    OR ("origen" = 'recepcion' AND "registrado_por" IS NOT NULL AND "dispositivo_id" IS NULL
      AND "cartel_id" IS NULL)
    OR ("origen" = 'cartel' AND "cartel_id" IS NOT NULL AND "dispositivo_id" IS NULL
      AND "registrado_por" IS NULL)
  );

-- La página del cartel no tiene sesión: antes de fijar el contexto solo se puede saber a
-- qué gimnasio pertenece su código, y solo si el cartel y el gimnasio siguen activos.
CREATE FUNCTION cartel_por_codigo(p_codigo text)
RETURNS TABLE (id uuid, gimnasio_id uuid, creado_por uuid, gimnasio text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.id, c.gimnasio_id, c.creado_por, g.nombre::text
  FROM public.carteles_asistencia c
  JOIN public.gimnasios g ON g.id = c.gimnasio_id
  WHERE c.codigo = p_codigo AND c.desactivado_en IS NULL AND g.activo
$$;
REVOKE ALL ON FUNCTION cartel_por_codigo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cartel_por_codigo(text) TO corexa_aplicacion;

-- Un gimnasio sin socios puede tener un cartel.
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

  DELETE FROM public.dispositivos_asistencia WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.carteles_asistencia WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.importaciones WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.sesiones
    WHERE usuario_id IN (SELECT id FROM public.usuarios WHERE gimnasio_id = v_gimnasio);
  DELETE FROM public.tokens_recuperacion
    WHERE usuario_id IN (SELECT id FROM public.usuarios WHERE gimnasio_id = v_gimnasio);
  DELETE FROM public.planes WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.usuarios WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.gimnasios WHERE id = v_gimnasio;
  RETURN 'eliminado';
END
$$;
