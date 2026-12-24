-- ===========================================================================
-- Avisos del cobro automático al socio (diseño 2026-12-15, §6.8 y §9.2).
-- La subida de monto solo rige si el socio recibió el aviso: `aviso_subida_en` marca que el correo
-- salió, y `aviso_subida_reservado_en` que un intento está en curso (o falló y se reintenta). Los
-- 7 días de aviso se cuentan desde el día en que el correo sale, así que `rige_desde` se vuelve a
-- calcular en esa misma escritura. Cualquier monto nuevo que se anote deja las dos marcas en nulo.
-- El correo que invita a volver a inscribirse tras una cancelación por cambio de fechas
-- (`aviso_reinscripcion_*`) usa la misma reserva: se manda una sola vez por suscripción cancelada.
-- ===========================================================================
ALTER TABLE "suscripciones_cobro"
  ADD COLUMN "aviso_subida_reservado_en" TIMESTAMPTZ(6),
  ADD COLUMN "aviso_subida_en" TIMESTAMPTZ(6),
  ADD COLUMN "aviso_reinscripcion_reservado_en" TIMESTAMPTZ(6),
  ADD COLUMN "aviso_reinscripcion_en" TIMESTAMPTZ(6);

-- Un aviso de subida solo existe junto a un monto nuevo anotado.
ALTER TABLE "suscripciones_cobro"
  ADD CONSTRAINT "suscripciones_cobro_aviso_subida_check" CHECK (
    "monto_nuevo" IS NOT NULL
    OR ("aviso_subida_reservado_en" IS NULL AND "aviso_subida_en" IS NULL)
  );

GRANT UPDATE ("aviso_subida_reservado_en", "aviso_subida_en",
              "aviso_reinscripcion_reservado_en", "aviso_reinscripcion_en")
  ON "suscripciones_cobro" TO corexa_aplicacion;
