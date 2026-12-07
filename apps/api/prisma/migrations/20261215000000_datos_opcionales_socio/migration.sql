-- ===========================================================================
-- Socios sin apellido ni teléfono (importación flexible). Diseño 2026-12-06.
--
-- Un socio importado puede traer solo el nombre y completarse después. Teléfono ausente es
-- NULL; apellido ausente es texto vacío. "Nuevo socio" los sigue exigiendo (lo valida la API).
-- `socios_telefono_check` ya deja pasar NULL.
-- ===========================================================================

ALTER TABLE "socios" ALTER COLUMN "telefono" DROP NOT NULL;

ALTER TABLE "socios" DROP CONSTRAINT "socios_nombre_check";
ALTER TABLE "socios" ADD CONSTRAINT "socios_nombre_check"
  CHECK (btrim("nombre") <> '' AND ("apellido" = '' OR btrim("apellido") <> ''));

-- Con NULL, "telefono LIKE" daría NULL y la regla se daría por cumplida: se exige aparte.
ALTER TABLE "socios" DROP CONSTRAINT "socios_whatsapp_check";
ALTER TABLE "socios" ADD CONSTRAINT "socios_whatsapp_check"
  CHECK (NOT "acepta_whatsapp" OR
    ("acepta_whatsapp_en" IS NOT NULL AND "telefono" IS NOT NULL AND "telefono" LIKE '+569%'));
