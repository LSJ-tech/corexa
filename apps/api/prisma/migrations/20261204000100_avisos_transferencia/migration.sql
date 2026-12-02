-- Etapa 3 de la plataforma comercial (diseño 2026-12-02): los datos para transferir que edita el
-- superadmin y el aviso "ya transferí" que envía el administrador de un gimnasio. El aviso no
-- cambia la suscripción: solo el superadmin, al ver la plata en su banco, lo confirma y recién
-- ahí se registra el pago.

-- ---------------------------------------------------------------------------
-- Ajustes de la plataforma. Hoy solo los datos para transferir. Los lee cualquier usuario con
-- sesión de un gimnasio (para saber a dónde transferir); los escribe solo el superadmin.
-- ---------------------------------------------------------------------------
CREATE TABLE "ajustes_plataforma" (
  "clave" VARCHAR(40) NOT NULL,
  "valor" VARCHAR(1000) NOT NULL,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_por" UUID,
  CONSTRAINT "ajustes_plataforma_pkey" PRIMARY KEY ("clave"),
  CONSTRAINT "ajustes_plataforma_clave_check" CHECK ("clave" IN ('datos_transferencia')),
  CONSTRAINT "ajustes_plataforma_actualizado_por_fkey" FOREIGN KEY ("actualizado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

ALTER TABLE "ajustes_plataforma" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ajustes_plataforma_lectura" ON "ajustes_plataforma" FOR SELECT TO corexa_aplicacion
  USING (app_es_superadmin() OR app_gimnasio_id() IS NOT NULL);
CREATE POLICY "ajustes_plataforma_alta" ON "ajustes_plataforma" FOR INSERT TO corexa_aplicacion
  WITH CHECK (app_es_superadmin());
CREATE POLICY "ajustes_plataforma_cambios" ON "ajustes_plataforma" FOR UPDATE TO corexa_aplicacion
  USING (app_es_superadmin()) WITH CHECK (app_es_superadmin());
GRANT SELECT, INSERT ON "ajustes_plataforma" TO corexa_aplicacion;
GRANT UPDATE ("valor", "actualizado_en", "actualizado_por") ON "ajustes_plataforma" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Aviso de transferencia: lo que el administrador del gimnasio dice que transfirió. Queda
-- pendiente hasta que el superadmin lo confirma (y se registra el pago) o lo rechaza. Un gimnasio
-- tiene a lo más uno pendiente, para que no se llene de avisos.
-- ---------------------------------------------------------------------------
CREATE TABLE "avisos_pago_suscripcion" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "fecha_pago" DATE NOT NULL,
  "monto" INTEGER NOT NULL,
  "meses" SMALLINT NOT NULL,
  "referencia" VARCHAR(120),
  "estado" VARCHAR(10) NOT NULL DEFAULT 'pendiente',
  "reportado_por" UUID NOT NULL,
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resuelto_por" UUID,
  "resuelto_en" TIMESTAMPTZ(6),
  "motivo_rechazo" VARCHAR(300),
  "pago_id" UUID,
  CONSTRAINT "avisos_pago_suscripcion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "avisos_pago_suscripcion_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "avisos_pago_suscripcion_reportado_por_fkey" FOREIGN KEY ("reportado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "avisos_pago_suscripcion_resuelto_por_fkey" FOREIGN KEY ("resuelto_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "avisos_pago_suscripcion_pago_id_fkey" FOREIGN KEY ("pago_id")
    REFERENCES "pagos_suscripcion" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "avisos_pago_suscripcion_monto_check" CHECK ("monto" > 0),
  CONSTRAINT "avisos_pago_suscripcion_meses_check" CHECK ("meses" BETWEEN 1 AND 24),
  CONSTRAINT "avisos_pago_suscripcion_estado_check" CHECK ("estado" IN ('pendiente', 'confirmado', 'rechazado')),
  CONSTRAINT "avisos_pago_suscripcion_resolucion_check" CHECK (
    ("estado" = 'pendiente' AND "resuelto_por" IS NULL AND "resuelto_en" IS NULL
       AND "motivo_rechazo" IS NULL AND "pago_id" IS NULL)
    OR ("estado" = 'confirmado' AND "resuelto_por" IS NOT NULL AND "resuelto_en" IS NOT NULL
       AND "motivo_rechazo" IS NULL AND "pago_id" IS NOT NULL)
    OR ("estado" = 'rechazado' AND "resuelto_por" IS NOT NULL AND "resuelto_en" IS NOT NULL
       AND "motivo_rechazo" IS NOT NULL AND "pago_id" IS NULL)
  )
);
CREATE UNIQUE INDEX "avisos_pago_suscripcion_pendiente_key"
  ON "avisos_pago_suscripcion" ("gimnasio_id") WHERE "estado" = 'pendiente';
CREATE INDEX "avisos_pago_suscripcion_gimnasio_id_id_idx"
  ON "avisos_pago_suscripcion" ("gimnasio_id", "id");

ALTER TABLE "avisos_pago_suscripcion" ENABLE ROW LEVEL SECURITY;
-- Cada gimnasio ve los suyos; el superadmin, todos.
CREATE POLICY "avisos_pago_lectura" ON "avisos_pago_suscripcion" FOR SELECT TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id() OR app_es_superadmin());
-- El gimnasio solo puede crear un aviso pendiente y suyo (lo exige además la API: solo su admin).
CREATE POLICY "avisos_pago_alta" ON "avisos_pago_suscripcion" FOR INSERT TO corexa_aplicacion
  WITH CHECK (
    "gimnasio_id" = app_gimnasio_id()
    AND "estado" = 'pendiente' AND "pago_id" IS NULL AND "resuelto_por" IS NULL
    AND "resuelto_en" IS NULL AND "motivo_rechazo" IS NULL
  );
-- Resolverlo (confirmar o rechazar) es solo del superadmin, sobre el gimnasio de su contexto.
CREATE POLICY "avisos_pago_cambios" ON "avisos_pago_suscripcion" FOR UPDATE TO corexa_aplicacion
  USING (app_es_superadmin() AND "gimnasio_id" = app_gimnasio_id())
  WITH CHECK (app_es_superadmin() AND "gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "avisos_pago_suscripcion" TO corexa_aplicacion;
GRANT UPDATE ("estado", "resuelto_por", "resuelto_en", "motivo_rechazo", "pago_id")
  ON "avisos_pago_suscripcion" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Un gimnasio sin socios ni pagos a la plataforma se puede eliminar aunque tenga avisos de
-- transferencia sin confirmar o rechazados: se borran con él.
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

  DELETE FROM public.dispositivos_asistencia WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.carteles_asistencia WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.importaciones WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.avisos_pago_suscripcion WHERE gimnasio_id = v_gimnasio;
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
