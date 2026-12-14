-- ===========================================================================
-- Cobro en línea: la dirección de pago de la preferencia. Se guarda para que un segundo
-- "Pagar" del socio con los mismos periodos reutilice el cobro y su preferencia, en vez de
-- crear otra en Mercado Pago. Es la dirección del proveedor (no lleva datos del socio) y se
-- completa después de crear el cobro, porque la llamada a Mercado Pago no va dentro de la
-- transacción que bloquea la membresía.
-- ===========================================================================
ALTER TABLE "cobros_en_linea" ADD COLUMN "url_pago" VARCHAR(500);

GRANT UPDATE ("url_pago") ON "cobros_en_linea" TO corexa_aplicacion;
