-- Congelar una membresía: desde cuándo y por qué. Al reactivar, el vencimiento se corre
-- los días que estuvo congelada.
ALTER TABLE "membresias"
  ADD COLUMN "congelada_desde" DATE,
  ADD COLUMN "motivo_congelamiento" VARCHAR(120);
GRANT UPDATE ("congelada_desde", "motivo_congelamiento") ON "membresias" TO corexa_aplicacion;
