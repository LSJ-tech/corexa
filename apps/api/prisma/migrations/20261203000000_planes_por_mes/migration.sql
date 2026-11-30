-- Planes por meses y visitas por semana (diseño 2026-11-29). Solo agrega columnas.
-- En un plan por meses, duracion_dias queda en 30 × meses para las versiones anteriores del
-- panel; el cálculo de vencimientos usa los meses.
ALTER TABLE "planes"
  ADD COLUMN "duracion_meses" SMALLINT,
  ADD COLUMN "visitas_semana" SMALLINT,
  ADD CONSTRAINT "planes_duracion_meses_check" CHECK ("duracion_meses" BETWEEN 1 AND 120),
  ADD CONSTRAINT "planes_visitas_semana_check" CHECK ("visitas_semana" BETWEEN 1 AND 7),
  ADD CONSTRAINT "planes_meses_dias_check"
    CHECK ("duracion_meses" IS NULL OR "duracion_dias" = "duracion_meses" * 30);
GRANT UPDATE ("duracion_meses", "visitas_semana") ON "planes" TO corexa_aplicacion;

-- El día del mes en que vence cada membresía. Opcional: durante un despliegue la versión
-- anterior inscribe sin él, y entonces vale el día del vencimiento.
ALTER TABLE "membresias"
  ADD COLUMN "dia_pago" SMALLINT,
  ADD CONSTRAINT "membresias_dia_pago_check" CHECK ("dia_pago" BETWEEN 1 AND 31);
UPDATE "membresias" SET "dia_pago" = EXTRACT(DAY FROM "vencimiento");
GRANT UPDATE ("dia_pago") ON "membresias" TO corexa_aplicacion;
