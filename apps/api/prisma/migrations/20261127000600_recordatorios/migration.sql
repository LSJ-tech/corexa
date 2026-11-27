-- ===========================================================================
-- Sprint 3: recordatorios de cobranza y ejecuciones de la tarea programada.
-- ===========================================================================

-- CreateEnum
CREATE TYPE "tipo_aviso" AS ENUM ('preventivo', 'vencido', 'moroso', 'pago_recibido');
CREATE TYPE "canal_aviso" AS ENUM ('whatsapp', 'correo');
CREATE TYPE "estado_recordatorio" AS ENUM ('pendiente', 'enviando', 'enviado', 'fallido', 'omitido');
CREATE TYPE "estado_ejecucion" AS ENUM ('en_curso', 'completada', 'fallida', 'fuera_de_ventana', 'bloqueada');

-- CreateTable
CREATE TABLE "recordatorios" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "gimnasio_id" UUID NOT NULL,
    "membresia_id" UUID NOT NULL,
    "tipo" "tipo_aviso" NOT NULL,
    "canal" "canal_aviso",
    "fecha_objetivo" DATE NOT NULL,
    "ciclo_vencimiento" DATE NOT NULL,
    "numero" SMALLINT NOT NULL,
    "estado" "estado_recordatorio" NOT NULL DEFAULT 'pendiente',
    "motivo_omision" VARCHAR(80),
    "intentos" SMALLINT NOT NULL DEFAULT 0,
    "reintentable" BOOLEAN NOT NULL DEFAULT false,
    "error" VARCHAR(300),
    "proveedor_mensaje_id" VARCHAR(200),
    "clave_idempotencia" VARCHAR(120) NOT NULL,
    "enviado_en" TIMESTAMPTZ(6),
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recordatorios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ejecuciones_job" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "nombre" VARCHAR(60) NOT NULL,
    "iniciado_en" TIMESTAMPTZ(6) NOT NULL,
    "terminado_en" TIMESTAMPTZ(6),
    "estado" "estado_ejecucion" NOT NULL DEFAULT 'en_curso',
    "resumen" JSONB NOT NULL DEFAULT '{}',
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ejecuciones_job_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "recordatorios_clave_idempotencia_key" ON "recordatorios"("clave_idempotencia");
CREATE INDEX "recordatorios_gimnasio_id_membresia_id_ciclo_vencimiento_idx" ON "recordatorios"("gimnasio_id", "membresia_id", "ciclo_vencimiento");
CREATE INDEX "recordatorios_gimnasio_id_estado_idx" ON "recordatorios"("gimnasio_id", "estado");
CREATE INDEX "ejecuciones_job_nombre_iniciado_en_idx" ON "ejecuciones_job"("nombre", "iniciado_en");

-- AddForeignKey
ALTER TABLE "recordatorios" ADD CONSTRAINT "recordatorios_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id") REFERENCES "gimnasios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "recordatorios" ADD CONSTRAINT "recordatorios_gimnasio_id_membresia_id_fkey" FOREIGN KEY ("gimnasio_id", "membresia_id") REFERENCES "membresias"("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Reglas que Prisma no expresa.
ALTER TABLE "recordatorios"
  ADD CONSTRAINT "recordatorios_numero_check" CHECK ("numero" BETWEEN 1 AND 3),
  ADD CONSTRAINT "recordatorios_intentos_check" CHECK ("intentos" BETWEEN 0 AND 3),
  ADD CONSTRAINT "recordatorios_omitido_check" CHECK ("estado" <> 'omitido' OR "motivo_omision" IS NOT NULL),
  ADD CONSTRAINT "recordatorios_enviado_check" CHECK ("estado" <> 'enviado' OR ("canal" IS NOT NULL AND "enviado_en" IS NOT NULL));

-- ---------------------------------------------------------------------------
-- recordatorios: aislamiento por gimnasio. La aplicación solo puede cambiar el
-- resultado del envío; a quién, de qué ciclo y con qué clave no cambian nunca.
-- ---------------------------------------------------------------------------
ALTER TABLE "recordatorios" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "recordatorios_aislamiento" ON "recordatorios" TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "recordatorios" TO corexa_aplicacion;
GRANT UPDATE ("estado", "canal", "intentos", "reintentable", "error", "proveedor_mensaje_id",
              "motivo_omision", "enviado_en", "actualizado_en")
  ON "recordatorios" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- ejecuciones_job: es de la plataforma, no de un gimnasio (no tiene gimnasio_id), y
-- su resumen solo guarda conteos. RLS activo, como en todas las tablas, con una
-- política abierta: lo que limita son los permisos.
-- ---------------------------------------------------------------------------
ALTER TABLE "ejecuciones_job" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ejecuciones_job_aplicacion" ON "ejecuciones_job" TO corexa_aplicacion
  USING (true)
  WITH CHECK (true);
GRANT SELECT, INSERT ON "ejecuciones_job" TO corexa_aplicacion;
GRANT UPDATE ("terminado_en", "estado", "resumen") ON "ejecuciones_job" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- La tarea programada no tiene usuario: necesita saber qué gimnasios recorrer. La
-- función entrega solo id y nombre de los activos; después, cada consulta va con el
-- contexto de ese gimnasio y le aplica RLS. Corre con los permisos del dueño de las
-- tablas (no necesita ser superusuario).
-- ---------------------------------------------------------------------------
CREATE FUNCTION gimnasios_para_job()
RETURNS TABLE (id uuid, nombre varchar)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT g.id, g.nombre FROM public.gimnasios g WHERE g.activo ORDER BY g.id
$$;

REVOKE ALL ON FUNCTION gimnasios_para_job() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gimnasios_para_job() TO corexa_aplicacion;
