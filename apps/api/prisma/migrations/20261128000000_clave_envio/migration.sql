-- Idempotencia de pagos: reenviar el mismo formulario no registra otro pago.
-- Los pagos anteriores quedan sin clave (los NULL no chocan en el índice único).
ALTER TABLE "pagos" ADD COLUMN "clave_envio" UUID;
CREATE UNIQUE INDEX "pagos_gimnasio_id_clave_envio_key" ON "pagos" ("gimnasio_id", "clave_envio");
