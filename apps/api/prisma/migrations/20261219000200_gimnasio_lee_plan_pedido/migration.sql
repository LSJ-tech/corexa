-- ===========================================================================
-- El gimnasio que pidió el plan Pro tiene que poder leer ese plan (nombre y precio) para ver su
-- solicitud en "Mi suscripción", aunque la solicitud siga pendiente o haya sido rechazada y su
-- suscripción todavía apunte al plan anterior. Solo se agrega el plan de sus propias solicitudes:
-- los demás planes comerciales siguen sin ser visibles para un gimnasio.
-- ===========================================================================
DROP POLICY "planes_comerciales_lectura" ON "planes_comerciales";
CREATE POLICY "planes_comerciales_lectura" ON "planes_comerciales" FOR SELECT TO corexa_aplicacion
  USING (
    app_es_superadmin()
    OR "id" IN (SELECT s."plan_id" FROM "suscripciones" s WHERE s."gimnasio_id" = app_gimnasio_id())
    OR "id" IN (
      SELECT sp."plan_pedido_id" FROM "solicitudes_plan" sp
      WHERE sp."gimnasio_id" = app_gimnasio_id()
    )
  );
