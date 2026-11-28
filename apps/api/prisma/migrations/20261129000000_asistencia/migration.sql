-- ===========================================================================
-- Control de asistencia (diseño 2026-11-28).
-- ===========================================================================

-- Código del QR de cada socio: 22 caracteres base64url a partir de los 16 bytes de un
-- UUID aleatorio (122 bits). Sin pgcrypto: gen_random_uuid es nativo.
CREATE FUNCTION generar_codigo_acceso() RETURNS text
LANGUAGE sql VOLATILE
SET search_path = pg_catalog
AS $$
  SELECT translate(rtrim(encode(uuid_send(gen_random_uuid()), 'base64'), '='), '+/', '-_')
$$;

-- El valor por defecto es volátil, así que cada socio existente recibe el suyo.
ALTER TABLE "socios"
  ADD COLUMN "codigo_acceso" VARCHAR(22) NOT NULL DEFAULT generar_codigo_acceso(),
  ADD COLUMN "codigo_acceso_creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "codigo_acceso_enviado_en" TIMESTAMPTZ(6);
ALTER TABLE "socios"
  ADD CONSTRAINT "socios_codigo_acceso_check" CHECK ("codigo_acceso" ~ '^[A-Za-z0-9_-]{22}$');
CREATE UNIQUE INDEX "socios_codigo_acceso_key" ON "socios" ("codigo_acceso");
GRANT UPDATE ("codigo_acceso", "codigo_acceso_creado_en", "codigo_acceso_enviado_en")
  ON "socios" TO corexa_aplicacion;

-- Tablets de entrada. No se borran: se revocan.
CREATE TABLE "dispositivos_asistencia" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "nombre" VARCHAR(60) NOT NULL,
  "token_hash" CHAR(64) NOT NULL,
  "creado_por" UUID NOT NULL,
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ultimo_uso_en" TIMESTAMPTZ(6),
  "revocado_en" TIMESTAMPTZ(6),
  "revocado_por" UUID,
  CONSTRAINT "dispositivos_asistencia_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "dispositivos_asistencia_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "dispositivos_asistencia_creado_por_fkey" FOREIGN KEY ("creado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "dispositivos_asistencia_revocado_por_fkey" FOREIGN KEY ("revocado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "dispositivos_asistencia_token_hash_key"
  ON "dispositivos_asistencia" ("token_hash");
CREATE UNIQUE INDEX "dispositivos_asistencia_gimnasio_id_id_key"
  ON "dispositivos_asistencia" ("gimnasio_id", "id");

-- Ingresos. Como la auditoría: la aplicación solo inserta y lee.
CREATE TABLE "asistencias" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "socio_id" UUID NOT NULL,
  "membresia_id" UUID,
  "registrado_en" TIMESTAMPTZ(6) NOT NULL,
  "fecha" DATE NOT NULL,
  "origen" VARCHAR(10) NOT NULL,
  "dispositivo_id" UUID,
  "registrado_por" UUID,
  "estado_cobranza" VARCHAR(12) NOT NULL,
  "alerta" VARCHAR(12),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "asistencias_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "asistencias_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "asistencias_gimnasio_id_socio_id_fkey" FOREIGN KEY ("gimnasio_id", "socio_id")
    REFERENCES "socios" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "asistencias_gimnasio_id_membresia_id_fkey" FOREIGN KEY ("gimnasio_id", "membresia_id")
    REFERENCES "membresias" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "asistencias_gimnasio_id_dispositivo_id_fkey" FOREIGN KEY ("gimnasio_id", "dispositivo_id")
    REFERENCES "dispositivos_asistencia" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "asistencias_registrado_por_fkey" FOREIGN KEY ("registrado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "asistencias_origen_check" CHECK (
    ("origen" = 'tablet' AND "dispositivo_id" IS NOT NULL AND "registrado_por" IS NULL)
    OR ("origen" = 'recepcion' AND "registrado_por" IS NOT NULL AND "dispositivo_id" IS NULL)
  ),
  CONSTRAINT "asistencias_estado_check" CHECK (
    "estado_cobranza" IN ('al_dia', 'por_vencer', 'vencido', 'moroso', 'congelado', 'sin_plan')
  ),
  CONSTRAINT "asistencias_alerta_check" CHECK (
    "alerta" IN ('con_deuda', 'congelado', 'sin_plan', 'inactivo')
  )
);
CREATE INDEX "asistencias_gimnasio_id_fecha_idx" ON "asistencias" ("gimnasio_id", "fecha");
CREATE INDEX "asistencias_gimnasio_id_socio_id_registrado_en_idx"
  ON "asistencias" ("gimnasio_id", "socio_id", "registrado_en" DESC);
CREATE INDEX "asistencias_alerta_idx" ON "asistencias" ("gimnasio_id", "alerta", "fecha")
  WHERE "alerta" IS NOT NULL;

ALTER TABLE "dispositivos_asistencia" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "dispositivos_asistencia_aislamiento" ON "dispositivos_asistencia"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "dispositivos_asistencia" TO corexa_aplicacion;
GRANT UPDATE ("ultimo_uso_en", "revocado_en", "revocado_por")
  ON "dispositivos_asistencia" TO corexa_aplicacion;

ALTER TABLE "asistencias" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "asistencias_aislamiento" ON "asistencias" TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "asistencias" TO corexa_aplicacion;

-- La tablet no tiene sesión de usuario: antes de fijar el contexto solo se puede saber a
-- qué gimnasio pertenece su token, y solo si sigue vigente.
CREATE FUNCTION dispositivo_por_token(p_hash text)
RETURNS TABLE (id uuid, gimnasio_id uuid, creado_por uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT d.id, d.gimnasio_id, d.creado_por
  FROM public.dispositivos_asistencia d
  JOIN public.gimnasios g ON g.id = d.gimnasio_id
  WHERE d.token_hash = p_hash AND d.revocado_en IS NULL AND g.activo
$$;
REVOKE ALL ON FUNCTION dispositivo_por_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dispositivo_por_token(text) TO corexa_aplicacion;

-- Un gimnasio sin socios no tiene asistencias, pero sí puede tener tablets.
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
