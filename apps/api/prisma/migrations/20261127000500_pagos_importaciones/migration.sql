-- ===========================================================================
-- Sprint 2: pagos e importaciones de socios.
-- ===========================================================================

-- CreateEnum
CREATE TYPE "medio_pago" AS ENUM ('efectivo', 'transferencia', 'tarjeta', 'link');

-- CreateTable
CREATE TABLE "pagos" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "gimnasio_id" UUID NOT NULL,
    "membresia_id" UUID NOT NULL,
    "monto" INTEGER NOT NULL,
    "medio" "medio_pago" NOT NULL,
    "fecha_pago" DATE NOT NULL,
    "referencia" VARCHAR(120),
    "registrado_por" UUID NOT NULL,
    "vencimiento_anterior" DATE NOT NULL,
    "vencimiento_nuevo" DATE NOT NULL,
    "anulado" BOOLEAN NOT NULL DEFAULT false,
    "motivo_anulacion" VARCHAR(300),
    "anulado_por" UUID,
    "anulado_en" TIMESTAMPTZ(6),
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pagos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "importaciones" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "gimnasio_id" UUID NOT NULL,
    "archivo" VARCHAR(255) NOT NULL,
    "filas_ok" INTEGER NOT NULL,
    "filas_error" INTEGER NOT NULL,
    "filas_omitidas" INTEGER NOT NULL,
    "detalle_errores" JSONB NOT NULL,
    "creado_por" UUID NOT NULL,
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "importaciones_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pagos_gimnasio_id_membresia_id_id_idx" ON "pagos"("gimnasio_id", "membresia_id", "id");

-- CreateIndex
CREATE INDEX "importaciones_gimnasio_id_creado_en_idx" ON "importaciones"("gimnasio_id", "creado_en");

-- AddForeignKey
ALTER TABLE "pagos" ADD CONSTRAINT "pagos_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id") REFERENCES "gimnasios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "pagos" ADD CONSTRAINT "pagos_gimnasio_id_membresia_id_fkey" FOREIGN KEY ("gimnasio_id", "membresia_id") REFERENCES "membresias"("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "pagos" ADD CONSTRAINT "pagos_registrado_por_fkey" FOREIGN KEY ("registrado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "pagos" ADD CONSTRAINT "pagos_anulado_por_fkey" FOREIGN KEY ("anulado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "importaciones" ADD CONSTRAINT "importaciones_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id") REFERENCES "gimnasios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "importaciones" ADD CONSTRAINT "importaciones_creado_por_fkey" FOREIGN KEY ("creado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Reglas que Prisma no expresa. Un pago anulado exige motivo, usuario y fecha a la vez;
-- uno vigente no puede tener ninguno de los tres.
ALTER TABLE "pagos"
  ADD CONSTRAINT "pagos_monto_check" CHECK ("monto" > 0),
  ADD CONSTRAINT "pagos_vencimiento_check" CHECK ("vencimiento_nuevo" > "vencimiento_anterior"),
  ADD CONSTRAINT "pagos_anulacion_check" CHECK (
    "anulado" = ("anulado_en" IS NOT NULL)
    AND "anulado" = ("anulado_por" IS NOT NULL)
    AND "anulado" = ("motivo_anulacion" IS NOT NULL));

ALTER TABLE "importaciones"
  ADD CONSTRAINT "importaciones_filas_check" CHECK ("filas_ok" >= 0 AND "filas_error" >= 0 AND "filas_omitidas" >= 0);

-- ---------------------------------------------------------------------------
-- RLS y permisos: aislamiento por gimnasio. Sin DELETE; un pago solo se anula.
-- ---------------------------------------------------------------------------
ALTER TABLE "pagos" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "pagos_aislamiento" ON "pagos" TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "pagos" TO corexa_aplicacion;
GRANT UPDATE ("anulado", "motivo_anulacion", "anulado_por", "anulado_en")
  ON "pagos" TO corexa_aplicacion;

ALTER TABLE "importaciones" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "importaciones_aislamiento" ON "importaciones" TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "importaciones" TO corexa_aplicacion;
