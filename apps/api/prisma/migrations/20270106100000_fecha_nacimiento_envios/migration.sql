-- ===========================================================================
-- Fecha de nacimiento en "Actualiza tus datos" (diseño 2026-12-31): el socio la envía para saber
-- quién es menor de edad. Acepta nulos por los envíos anteriores. Insertar, leer y borrar ya
-- valen para toda la tabla; actualizar se concede columna por columna, para el reenvío.
-- ===========================================================================
ALTER TABLE "envios_datos" ADD COLUMN "fecha_nacimiento" DATE;
GRANT UPDATE ("fecha_nacimiento") ON "envios_datos" TO corexa_aplicacion;
