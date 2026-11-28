-- Desde cuándo es socio del gimnasio (no cuándo se registró en el sistema). Opcional.
ALTER TABLE "socios" ADD COLUMN "fecha_ingreso" DATE;
GRANT UPDATE ("fecha_ingreso") ON "socios" TO corexa_aplicacion;
