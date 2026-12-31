-- ===========================================================================
-- RUT de hasta 9 cifras (diseño 2026-12-30): los provisorios que reciben algunos extranjeros
-- tienen 9. Solo se ensancha la columna (no reescribe la tabla) y se recrea su CHECK con el
-- mismo nombre. Los índices, las funciones, los permisos y el RUT pendiente no cambian.
-- ===========================================================================
-- En el orden en que las transacciones de la API toman las tablas, para no cruzarse con ellas.
ALTER TABLE "gimnasios" ALTER COLUMN "rut" TYPE VARCHAR(11);
ALTER TABLE "gimnasios" DROP CONSTRAINT "gimnasios_rut_check",
  ADD CONSTRAINT "gimnasios_rut_check" CHECK ("rut" IS NULL OR "rut" ~ '^[1-9][0-9]{0,8}-[0-9K]$');

ALTER TABLE "envios_datos" ALTER COLUMN "rut" TYPE VARCHAR(11);
ALTER TABLE "envios_datos" DROP CONSTRAINT "envios_datos_rut_check",
  ADD CONSTRAINT "envios_datos_rut_check" CHECK ("rut" ~ '^[1-9][0-9]{0,8}-[0-9K]$');

ALTER TABLE "socios" ALTER COLUMN "rut" TYPE VARCHAR(11);
ALTER TABLE "socios" DROP CONSTRAINT "socios_rut_check",
  ADD CONSTRAINT "socios_rut_check" CHECK ("rut" ~ '^[1-9][0-9]{0,8}-[0-9K]$');
