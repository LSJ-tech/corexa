-- ===========================================================================
-- El logo del gimnasio en Mi carnet (diseño 2026-12-29): una fila por gimnasio con el ícono en
-- PNG de 192 y 512. Va aparte de "gimnasios" para que las demás consultas no carguen la imagen.
--
-- Su llave borra en CASCADA: es un adorno y no debe impedir eliminar un gimnasio vacío. La
-- aplicación sigue sin permiso de borrar: "Quitar logo" vacía las dos imágenes.
-- ===========================================================================
CREATE TABLE "logos_gimnasio" (
  "gimnasio_id" UUID NOT NULL,
  "icono_192" BYTEA,
  "icono_512" BYTEA,
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "logos_gimnasio_pkey" PRIMARY KEY ("gimnasio_id"),
  CONSTRAINT "logos_gimnasio_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE CASCADE ON UPDATE RESTRICT,
  -- Las dos imágenes o ninguna, y ninguna sobre su máximo (150 KB y 800 KB).
  CONSTRAINT "logos_gimnasio_completo_check" CHECK (("icono_192" IS NULL) = ("icono_512" IS NULL)),
  CONSTRAINT "logos_gimnasio_peso_check" CHECK (
    octet_length("icono_192") <= 153600 AND octet_length("icono_512") <= 819200
  )
);

ALTER TABLE "logos_gimnasio" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "logos_gimnasio_aislamiento" ON "logos_gimnasio"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "logos_gimnasio" TO corexa_aplicacion;
GRANT UPDATE ("icono_192", "icono_512", "actualizado_en") ON "logos_gimnasio" TO corexa_aplicacion;
