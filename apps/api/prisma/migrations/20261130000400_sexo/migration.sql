-- Sexo del socio: opcional (los existentes quedan sin dato).
ALTER TABLE "socios" ADD COLUMN "sexo" VARCHAR(10);
ALTER TABLE "socios"
  ADD CONSTRAINT "socios_sexo_check" CHECK ("sexo" IN ('femenino', 'masculino', 'otro', 'no_indica'));
GRANT UPDATE ("sexo") ON "socios" TO corexa_aplicacion;
