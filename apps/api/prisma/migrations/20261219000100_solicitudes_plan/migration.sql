-- ===========================================================================
-- Pedir el plan Pro (diseño 2026-12-14): un gimnasio en Básico pide pasar al Pro pagando solo la
-- diferencia por lo que le queda pagado, y el superadmin lo confirma o rechaza. La solicitud
-- guarda el monto fijado al pedir; el pago que trae el cambio es un pago de tipo `cambio_plan`
-- (un ingreso que no mueve la vigencia).
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Los pagos de la suscripción ganan un tipo. Una mensualidad extiende la vigencia (1 a 24
-- meses); un cambio de plan no (0 meses) y guarda el plan y el precio de antes para poder
-- devolverlos al anular. Una mensualidad también puede traerlos (la del caso "vencida").
-- ---------------------------------------------------------------------------
ALTER TABLE "pagos_suscripcion"
  ADD COLUMN "tipo" VARCHAR(12) NOT NULL DEFAULT 'mensualidad',
  ADD COLUMN "plan_anterior_id" UUID,
  ADD COLUMN "precio_anterior" INTEGER,
  ADD CONSTRAINT "pagos_suscripcion_plan_anterior_id_fkey" FOREIGN KEY ("plan_anterior_id")
    REFERENCES "planes_comerciales" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "pagos_suscripcion_precio_anterior_check"
    CHECK ("precio_anterior" IS NULL OR "precio_anterior" >= 0);

ALTER TABLE "pagos_suscripcion" DROP CONSTRAINT "pagos_suscripcion_meses_check";
ALTER TABLE "pagos_suscripcion" ADD CONSTRAINT "pagos_suscripcion_meses_check" CHECK (
  ("tipo" = 'mensualidad' AND "meses" BETWEEN 1 AND 24)
  OR ("tipo" = 'cambio_plan' AND "meses" = 0
      AND "plan_anterior_id" IS NOT NULL AND "precio_anterior" IS NOT NULL)
);

-- ---------------------------------------------------------------------------
-- La solicitud de cambio a Pro. Queda pendiente hasta que el superadmin la confirma (cambia el
-- plan y, si hay monto, se registra el pago) o la rechaza. Un gimnasio tiene a lo más una
-- pendiente. Con monto 0 (precio especial igual o mayor que el Pro) no hay pago: confirmada
-- puede quedar sin `pago_id`.
-- ---------------------------------------------------------------------------
CREATE TABLE "solicitudes_plan" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "plan_pedido_id" UUID NOT NULL,
  "estado" VARCHAR(10) NOT NULL DEFAULT 'pendiente',
  "tipo" VARCHAR(12) NOT NULL,
  "monto" INTEGER NOT NULL,
  "meses" SMALLINT NOT NULL,
  "dias" SMALLINT NOT NULL,
  "fecha_pago" DATE,
  "referencia" VARCHAR(120),
  "plan_anterior_id" UUID NOT NULL,
  "precio_anterior" INTEGER NOT NULL,
  "vigente_hasta_al_pedir" DATE,
  "pedido_por" UUID NOT NULL,
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resuelto_por" UUID,
  "resuelto_en" TIMESTAMPTZ(6),
  "motivo_rechazo" VARCHAR(300),
  "pago_id" UUID,
  CONSTRAINT "solicitudes_plan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "solicitudes_plan_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "solicitudes_plan_plan_pedido_id_fkey" FOREIGN KEY ("plan_pedido_id")
    REFERENCES "planes_comerciales" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "solicitudes_plan_plan_anterior_id_fkey" FOREIGN KEY ("plan_anterior_id")
    REFERENCES "planes_comerciales" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "solicitudes_plan_pedido_por_fkey" FOREIGN KEY ("pedido_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "solicitudes_plan_resuelto_por_fkey" FOREIGN KEY ("resuelto_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "solicitudes_plan_pago_id_fkey" FOREIGN KEY ("pago_id")
    REFERENCES "pagos_suscripcion" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "solicitudes_plan_estado_check"
    CHECK ("estado" IN ('pendiente', 'confirmada', 'rechazada')),
  CONSTRAINT "solicitudes_plan_tipo_check"
    CHECK ("tipo" IN ('diferencia', 'mensualidad', 'sin_cobro')),
  CONSTRAINT "solicitudes_plan_monto_check" CHECK ("monto" >= 0),
  CONSTRAINT "solicitudes_plan_meses_check" CHECK ("meses" >= 0),
  CONSTRAINT "solicitudes_plan_dias_check" CHECK ("dias" BETWEEN 0 AND 30),
  CONSTRAINT "solicitudes_plan_precio_anterior_check" CHECK ("precio_anterior" >= 0),
  CONSTRAINT "solicitudes_plan_fecha_pago_check" CHECK ("monto" = 0 OR "fecha_pago" IS NOT NULL),
  CONSTRAINT "solicitudes_plan_resolucion_check" CHECK (
    ("estado" = 'pendiente' AND "resuelto_por" IS NULL AND "resuelto_en" IS NULL
       AND "motivo_rechazo" IS NULL AND "pago_id" IS NULL)
    OR ("estado" = 'confirmada' AND "resuelto_por" IS NOT NULL AND "resuelto_en" IS NOT NULL
       AND "motivo_rechazo" IS NULL)
    OR ("estado" = 'rechazada' AND "resuelto_por" IS NOT NULL AND "resuelto_en" IS NOT NULL
       AND "motivo_rechazo" IS NOT NULL AND "pago_id" IS NULL)
  )
);
CREATE UNIQUE INDEX "solicitudes_plan_pendiente_key"
  ON "solicitudes_plan" ("gimnasio_id") WHERE "estado" = 'pendiente';
CREATE INDEX "solicitudes_plan_gimnasio_id_id_idx" ON "solicitudes_plan" ("gimnasio_id", "id");

ALTER TABLE "solicitudes_plan" ENABLE ROW LEVEL SECURITY;
-- Cada gimnasio ve las suyas; el superadmin, todas.
CREATE POLICY "solicitudes_plan_lectura" ON "solicitudes_plan" FOR SELECT TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id() OR app_es_superadmin());
-- El gimnasio solo puede crear una solicitud pendiente y suya (lo exige además la API: solo su
-- administrador).
CREATE POLICY "solicitudes_plan_alta" ON "solicitudes_plan" FOR INSERT TO corexa_aplicacion
  WITH CHECK (
    "gimnasio_id" = app_gimnasio_id()
    AND "estado" = 'pendiente' AND "pago_id" IS NULL AND "resuelto_por" IS NULL
    AND "resuelto_en" IS NULL AND "motivo_rechazo" IS NULL
  );
-- Resolverla (confirmar o rechazar) es solo del superadmin, sobre el gimnasio de su contexto.
CREATE POLICY "solicitudes_plan_cambios" ON "solicitudes_plan" FOR UPDATE TO corexa_aplicacion
  USING (app_es_superadmin() AND "gimnasio_id" = app_gimnasio_id())
  WITH CHECK (app_es_superadmin() AND "gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "solicitudes_plan" TO corexa_aplicacion;
GRANT UPDATE ("estado", "resuelto_por", "resuelto_en", "motivo_rechazo", "pago_id")
  ON "solicitudes_plan" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- El plan Pro que se le ofrece al gimnasio del contexto: el plan activo con cobro en línea de
-- menor precio. Un gimnasio solo puede leer su propio plan comercial, así que no podría ver el
-- Pro; esta función solo devuelve ese plan y nada si no hay gimnasio en el contexto.
-- ---------------------------------------------------------------------------
CREATE FUNCTION plan_pro_ofrecido()
RETURNS TABLE (id uuid, nombre text, precio_mensual integer)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT p.id, p.nombre::text, p.precio_mensual
  FROM public.planes_comerciales p
  WHERE public.app_gimnasio_id() IS NOT NULL
    AND p.activo
    AND 'cobro_en_linea' = ANY (p.funciones)
  ORDER BY p.precio_mensual, p.id
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION plan_pro_ofrecido() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plan_pro_ofrecido() TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Un gimnasio sin socios ni pagos a la plataforma se puede eliminar aunque tenga solicitudes de
-- cambio de plan: se borran con él (antes que los usuarios, a los que apuntan).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION eliminar_gimnasio_vacio() RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_gimnasio uuid := public.app_gimnasio_id();
BEGIN
  IF NOT public.app_es_superadmin() THEN
    RAISE EXCEPTION 'solo el superadmin puede eliminar gimnasios'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Bloquea la fila: nadie puede agregar un socio mientras se revisa y se borra.
  PERFORM 1 FROM public.gimnasios WHERE id = v_gimnasio FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'no_existe';
  END IF;
  IF EXISTS (SELECT 1 FROM public.socios WHERE gimnasio_id = v_gimnasio) THEN
    RETURN 'con_socios';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pagos_suscripcion WHERE gimnasio_id = v_gimnasio) THEN
    RETURN 'con_pagos';
  END IF;

  DELETE FROM public.cobros_en_linea WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.enlaces_pago WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.cuentas_cobro WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.dispositivos_asistencia WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.carteles_asistencia WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.importaciones WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.avisos_pago_suscripcion WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.solicitudes_plan WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.aceptaciones_terminos WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.sesiones
    WHERE usuario_id IN (SELECT id FROM public.usuarios WHERE gimnasio_id = v_gimnasio);
  DELETE FROM public.tokens_recuperacion
    WHERE usuario_id IN (SELECT id FROM public.usuarios WHERE gimnasio_id = v_gimnasio);
  UPDATE public.suscripciones SET referido_por_id = NULL WHERE referido_por_id = v_gimnasio;
  DELETE FROM public.suscripciones WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.planes WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.usuarios WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.gimnasios WHERE id = v_gimnasio;
  RETURN 'eliminado';
END
$$;
