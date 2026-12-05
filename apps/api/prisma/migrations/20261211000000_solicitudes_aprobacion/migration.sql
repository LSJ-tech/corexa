-- Solicitudes de aprobación (diseño 2026-12-05): el entrenador pide una acción delicada (anular un
-- pago, autorizar un ingreso) y un administrador o staff la aprueba o la rechaza. Al aprobar, la
-- API ejecuta la acción con las mismas reglas que la ruta directa.
--
-- "entidad_id" y "socio_id" NO tienen llave foránea, a propósito: eliminar los datos de un socio
-- (Ley 21.719) borra su fila cuando no tiene historial, y una llave la bloquearía. Son solo
-- referencias; la lista las une por fuera y tolera que ya no existan.
CREATE TABLE "solicitudes_aprobacion" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "tipo" VARCHAR(20) NOT NULL,
  "estado" VARCHAR(12) NOT NULL DEFAULT 'pendiente',
  "entidad_id" UUID NOT NULL,
  "socio_id" UUID,
  "motivo" VARCHAR(300) NOT NULL,
  "solicitante_id" UUID NOT NULL,
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expira_en" TIMESTAMPTZ(6) NOT NULL,
  "resuelta_por" UUID,
  "resuelta_en" TIMESTAMPTZ(6),
  "motivo_rechazo" VARCHAR(300),
  "resultado" VARCHAR(300),
  CONSTRAINT "solicitudes_aprobacion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "solicitudes_aprobacion_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "solicitudes_aprobacion_solicitante_id_fkey" FOREIGN KEY ("solicitante_id")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "solicitudes_aprobacion_resuelta_por_fkey" FOREIGN KEY ("resuelta_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "solicitudes_aprobacion_tipo_check"
    CHECK ("tipo" IN ('anular_pago', 'autorizar_ingreso')),
  CONSTRAINT "solicitudes_aprobacion_estado_check"
    CHECK ("estado" IN ('pendiente', 'aprobada', 'rechazada', 'vencida', 'no_aplicable')),
  CONSTRAINT "solicitudes_aprobacion_resolucion_check" CHECK (
    ("estado" = 'pendiente' AND "resuelta_por" IS NULL AND "resuelta_en" IS NULL
       AND "motivo_rechazo" IS NULL AND "resultado" IS NULL)
    OR ("estado" = 'aprobada' AND "resuelta_por" IS NOT NULL AND "resuelta_en" IS NOT NULL
       AND "motivo_rechazo" IS NULL AND "resultado" IS NULL)
    OR ("estado" = 'rechazada' AND "resuelta_por" IS NOT NULL AND "resuelta_en" IS NOT NULL
       AND "motivo_rechazo" IS NOT NULL AND "resultado" IS NULL)
    OR ("estado" = 'no_aplicable' AND "resuelta_por" IS NOT NULL AND "resuelta_en" IS NOT NULL
       AND "motivo_rechazo" IS NULL AND "resultado" IS NOT NULL)
    OR ("estado" = 'vencida' AND "resuelta_por" IS NULL AND "resuelta_en" IS NOT NULL
       AND "motivo_rechazo" IS NULL AND "resultado" IS NULL)
  )
);
-- Una sola pendiente por tipo y entidad (la segunda petición es un reintento o un doble clic).
CREATE UNIQUE INDEX "solicitudes_aprobacion_pendiente_key"
  ON "solicitudes_aprobacion" ("gimnasio_id", "tipo", "entidad_id") WHERE "estado" = 'pendiente';
CREATE INDEX "solicitudes_aprobacion_gimnasio_id_estado_creado_en_idx"
  ON "solicitudes_aprobacion" ("gimnasio_id", "estado", "creado_en" DESC);
CREATE INDEX "solicitudes_aprobacion_socio_id_idx"
  ON "solicitudes_aprobacion" ("socio_id") WHERE "socio_id" IS NOT NULL;

ALTER TABLE "solicitudes_aprobacion" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "solicitudes_aprobacion_aislamiento" ON "solicitudes_aprobacion"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
-- Sin DELETE. Al resolver solo cambian estas columnas; el tipo, el solicitante y el motivo no.
GRANT SELECT, INSERT ON "solicitudes_aprobacion" TO corexa_aplicacion;
GRANT UPDATE ("estado", "resuelta_por", "resuelta_en", "motivo_rechazo", "resultado")
  ON "solicitudes_aprobacion" TO corexa_aplicacion;
