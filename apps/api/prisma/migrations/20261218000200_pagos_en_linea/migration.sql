-- ===========================================================================
-- Pagos en línea (diseño 2026-12-13): un pago que confirma Mercado Pago no lo registra
-- ninguna persona, así que `pagos.registrado_por` puede quedar vacío. Solo vale para el
-- medio `link`: cualquier pago en efectivo, transferencia o tarjeta sigue exigiendo quién
-- lo registró. La llave hacia usuarios (RESTRICT) no cambia.
-- ===========================================================================

ALTER TABLE "pagos" ALTER COLUMN "registrado_por" DROP NOT NULL;

ALTER TABLE "pagos"
  ADD CONSTRAINT "pagos_registrado_por_check" CHECK ("registrado_por" IS NOT NULL OR "medio" = 'link');
