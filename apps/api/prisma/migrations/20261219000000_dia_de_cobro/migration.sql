-- Día de cobro común (diseño 2026-12-14): todos los gimnasios pagan a COREXA el mismo día del
-- mes. Cada suscripción guarda desde cuándo usa COREXA (`inicio`, opcional para los gimnasios que
-- ya existían), y el día de cobro de la plataforma es un ajuste que edita el superadmin.

ALTER TABLE "suscripciones" ADD COLUMN "inicio" DATE;
GRANT UPDATE ("inicio") ON "suscripciones" TO corexa_aplicacion;

ALTER TABLE "ajustes_plataforma" DROP CONSTRAINT "ajustes_plataforma_clave_check";
ALTER TABLE "ajustes_plataforma" ADD CONSTRAINT "ajustes_plataforma_clave_check"
  CHECK ("clave" IN ('datos_transferencia', 'datos_proveedor', 'dia_cobro'));

INSERT INTO "ajustes_plataforma" ("clave", "valor") VALUES ('dia_cobro', '25');
