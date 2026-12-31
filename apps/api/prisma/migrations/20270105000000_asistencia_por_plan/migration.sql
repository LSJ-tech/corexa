-- ===========================================================================
-- Asistencia por plan (diseño 2026-12-30): cada ingreso guarda el plan que el socio tenía al
-- entrar, para que un cambio de plan no mueva los meses ya pasados. Sin permisos nuevos: la
-- aplicación ya puede insertar en "asistencias" y solo actualiza las columnas de la anulación.
-- ===========================================================================
ALTER TABLE "asistencias" ADD COLUMN "plan_id" UUID;

-- Los ingresos ya guardados toman, por única vez, el plan que hoy tiene su membresía.
UPDATE "asistencias" SET "plan_id" = m."plan_id"
FROM "membresias" m
WHERE m."id" = "asistencias"."membresia_id";

ALTER TABLE "asistencias" ADD CONSTRAINT "asistencias_gimnasio_id_plan_id_fkey"
  FOREIGN KEY ("gimnasio_id", "plan_id") REFERENCES "planes" ("gimnasio_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;
