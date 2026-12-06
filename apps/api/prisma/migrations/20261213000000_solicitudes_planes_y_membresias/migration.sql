-- Etapa 3 de las aprobaciones (diseño 2026-12-05): el entrenador también pide crear o editar un
-- plan, poner o quitar un precio especial, congelar y reactivar. Se suman los tipos y una columna
-- con lo pedido.

ALTER TABLE "solicitudes_aprobacion" DROP CONSTRAINT "solicitudes_aprobacion_tipo_check";
ALTER TABLE "solicitudes_aprobacion" ADD CONSTRAINT "solicitudes_aprobacion_tipo_check"
  CHECK ("tipo" IN ('anular_pago', 'autorizar_ingreso', 'crear_plan', 'editar_plan',
                    'precio_especial', 'congelar', 'reactivar'));

-- Lo pedido, sin texto libre (el motivo va en "motivo", que la eliminación de datos de un socio
-- ya redacta). Inmutable: la aplicación no tiene GRANT UPDATE sobre esta columna.
ALTER TABLE "solicitudes_aprobacion" ADD COLUMN "datos" JSONB;
ALTER TABLE "solicitudes_aprobacion" ADD CONSTRAINT "solicitudes_aprobacion_datos_check"
  CHECK (("datos" IS NULL OR jsonb_typeof("datos") = 'object')
     AND ("tipo" IN ('anular_pago', 'autorizar_ingreso') OR "datos" IS NOT NULL));
