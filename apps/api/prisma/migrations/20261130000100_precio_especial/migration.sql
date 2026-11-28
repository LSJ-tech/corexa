-- Precio especial de un socio: reemplaza al del plan en sus renovaciones. Va en la
-- membresía, porque se acordó sobre ese plan.
ALTER TABLE "membresias"
  ADD COLUMN "precio_especial" INTEGER,
  ADD COLUMN "motivo_precio_especial" VARCHAR(120);
ALTER TABLE "membresias"
  ADD CONSTRAINT "membresias_precio_especial_check" CHECK (
    ("precio_especial" IS NULL AND "motivo_precio_especial" IS NULL)
    OR ("precio_especial" > 0 AND "motivo_precio_especial" IS NOT NULL)
  );
GRANT UPDATE ("precio_especial", "motivo_precio_especial") ON "membresias" TO corexa_aplicacion;
