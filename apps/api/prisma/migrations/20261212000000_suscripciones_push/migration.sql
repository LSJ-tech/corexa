-- Avisos al celular (diseño 2026-12-05, etapa 2): un aparato (navegador instalado como app) que
-- quiere recibir un aviso cuando llega una solicitud de aprobación. Una fila por gimnasio y por
-- aparato.
--
-- La aplicación no tiene DELETE (invariante del proyecto): "dar de baja" un aparato es dejarlo
-- "activa = false", y si el mismo aparato vuelve a activar los avisos la fila se reactiva.
-- El "endpoint" y las claves son del aparato: no salen de la API en ninguna respuesta.
CREATE TABLE "suscripciones_push" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "usuario_id" UUID NOT NULL,
  "endpoint" VARCHAR(2048) NOT NULL,
  "p256dh" VARCHAR(100) NOT NULL,
  "auth" VARCHAR(32) NOT NULL,
  "aparato" VARCHAR(80),
  "activa" BOOLEAN NOT NULL DEFAULT true,
  "creada_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizada_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "suscripciones_push_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "suscripciones_push_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "suscripciones_push_usuario_id_fkey" FOREIGN KEY ("usuario_id")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "suscripciones_push_gimnasio_id_endpoint_key"
  ON "suscripciones_push" ("gimnasio_id", "endpoint");
CREATE INDEX "suscripciones_push_gimnasio_id_activa_idx"
  ON "suscripciones_push" ("gimnasio_id", "activa");
CREATE INDEX "suscripciones_push_usuario_id_idx" ON "suscripciones_push" ("usuario_id");

ALTER TABLE "suscripciones_push" ENABLE ROW LEVEL SECURITY;
-- Además del aislamiento por gimnasio, el aparato solo puede ligarse a un usuario del mismo
-- gimnasio (la llave foránea sola no lo comprueba).
CREATE POLICY "suscripciones_push_aislamiento" ON "suscripciones_push"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK (
    "gimnasio_id" = app_gimnasio_id()
    AND EXISTS (
      SELECT 1 FROM "usuarios" u
      WHERE u."id" = "suscripciones_push"."usuario_id"
        AND u."gimnasio_id" = "suscripciones_push"."gimnasio_id"
    )
  );
-- Sin DELETE y sin poder cambiar "gimnasio_id" ni "endpoint".
GRANT SELECT, INSERT ON "suscripciones_push" TO corexa_aplicacion;
GRANT UPDATE ("usuario_id", "p256dh", "auth", "aparato", "activa", "actualizada_en")
  ON "suscripciones_push" TO corexa_aplicacion;
