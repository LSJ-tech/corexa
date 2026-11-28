-- Un ingreso mal registrado no se borra: se anula, y deja de contar en los reportes.
ALTER TABLE "asistencias"
  ADD COLUMN "anulada_en" TIMESTAMPTZ(6),
  ADD COLUMN "anulada_por" UUID,
  ADD COLUMN "motivo_anulacion" VARCHAR(300);
ALTER TABLE "asistencias"
  ADD CONSTRAINT "asistencias_anulada_por_fkey" FOREIGN KEY ("anulada_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "asistencias_anulacion_check" CHECK (
    ("anulada_en" IS NULL AND "anulada_por" IS NULL AND "motivo_anulacion" IS NULL)
    OR ("anulada_en" IS NOT NULL AND "anulada_por" IS NOT NULL AND "motivo_anulacion" IS NOT NULL)
  );
-- Solo las columnas de anulación: el resto del ingreso sigue siendo inmutable.
GRANT UPDATE ("anulada_en", "anulada_por", "motivo_anulacion")
  ON "asistencias" TO corexa_aplicacion;
