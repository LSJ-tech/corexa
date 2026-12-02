-- Plataforma comercial (diseño 2026-12-02): planes que vende COREXA, la suscripción de cada
-- gimnasio y los pagos por transferencia que recibe la plataforma. Es el negocio del
-- superadmin: solo él escribe, y cada gimnasio solo puede leer lo suyo. Los datos de uso que
-- ve el superadmin son cantidades, nunca datos personales de socios ni montos de los gimnasios.

-- ---------------------------------------------------------------------------
-- Planes comerciales: una lista global (no pertenece a un gimnasio, por eso no lleva
-- gimnasio_id: excepción justificada de CLAUDE.md §6.1). El tope de socios solo informa.
-- ---------------------------------------------------------------------------
CREATE TABLE "planes_comerciales" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "nombre" VARCHAR(60) NOT NULL,
  "precio_mensual" INTEGER NOT NULL,
  "tope_socios" INTEGER,
  "activo" BOOLEAN NOT NULL DEFAULT true,
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "planes_comerciales_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "planes_comerciales_precio_check" CHECK ("precio_mensual" > 0),
  CONSTRAINT "planes_comerciales_tope_check" CHECK ("tope_socios" IS NULL OR "tope_socios" > 0)
);
CREATE UNIQUE INDEX "planes_comerciales_nombre_key" ON "planes_comerciales" ("nombre");

-- ---------------------------------------------------------------------------
-- Suscripción: una por gimnasio. El estado (en prueba, activa, vencida...) se calcula en
-- packages/shared a partir de estas fechas; no se guarda.
-- ---------------------------------------------------------------------------
CREATE TABLE "suscripciones" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "plan_id" UUID NOT NULL,
  -- Lo que paga este gimnasio por mes. Parte igual al del plan; puede ser menor con un motivo.
  "precio_mensual" INTEGER NOT NULL,
  "motivo_precio" VARCHAR(200),
  "prueba_hasta" DATE,
  -- Hasta cuándo está pagado (inclusive). Nulo antes del primer pago.
  "vigente_hasta" DATE,
  -- Día del mes en que vence cada período: evita que un día 31 se corra al pasar por febrero.
  "dia_cobro" SMALLINT,
  "suspendida_en" TIMESTAMPTZ(6),
  "motivo_suspension" VARCHAR(300),
  "cancelada_en" TIMESTAMPTZ(6),
  "motivo_cancelacion" VARCHAR(300),
  "referido_por_id" UUID,
  "notas" VARCHAR(500),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "suscripciones_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "suscripciones_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "suscripciones_plan_id_fkey" FOREIGN KEY ("plan_id")
    REFERENCES "planes_comerciales" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "suscripciones_referido_por_id_fkey" FOREIGN KEY ("referido_por_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "suscripciones_precio_check" CHECK ("precio_mensual" >= 0),
  CONSTRAINT "suscripciones_dia_cobro_check" CHECK ("dia_cobro" IS NULL OR "dia_cobro" BETWEEN 1 AND 31),
  CONSTRAINT "suscripciones_referido_check" CHECK ("referido_por_id" IS NULL OR "referido_por_id" <> "gimnasio_id"),
  CONSTRAINT "suscripciones_suspension_check" CHECK (("suspendida_en" IS NULL) = ("motivo_suspension" IS NULL)),
  CONSTRAINT "suscripciones_cancelacion_check" CHECK (("cancelada_en" IS NULL) = ("motivo_cancelacion" IS NULL))
);
CREATE UNIQUE INDEX "suscripciones_gimnasio_id_key" ON "suscripciones" ("gimnasio_id");
CREATE INDEX "suscripciones_plan_id_idx" ON "suscripciones" ("plan_id");
CREATE INDEX "suscripciones_referido_por_id_idx" ON "suscripciones" ("referido_por_id");

-- ---------------------------------------------------------------------------
-- Pagos de la suscripción: lo que el gimnasio le transfiere a la plataforma. Nunca se
-- borran: se anulan con motivo. Solo se puede anular el último pago válido de un gimnasio.
-- ---------------------------------------------------------------------------
CREATE TABLE "pagos_suscripcion" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "monto" INTEGER NOT NULL,
  "meses" SMALLINT NOT NULL,
  "fecha_pago" DATE NOT NULL,
  "referencia" VARCHAR(120),
  -- Número de la boleta o factura, si se emitió una. El sistema no emite documentos.
  "documento" VARCHAR(60),
  "vencimiento_anterior" DATE,
  "dia_cobro_anterior" SMALLINT,
  "vigente_hasta" DATE NOT NULL,
  "registrado_por" UUID NOT NULL,
  "anulado" BOOLEAN NOT NULL DEFAULT false,
  "motivo_anulacion" VARCHAR(300),
  "anulado_por" UUID,
  "anulado_en" TIMESTAMPTZ(6),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "clave_envio" UUID,
  CONSTRAINT "pagos_suscripcion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pagos_suscripcion_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "pagos_suscripcion_registrado_por_fkey" FOREIGN KEY ("registrado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "pagos_suscripcion_anulado_por_fkey" FOREIGN KEY ("anulado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "pagos_suscripcion_monto_check" CHECK ("monto" >= 0),
  CONSTRAINT "pagos_suscripcion_meses_check" CHECK ("meses" BETWEEN 1 AND 24),
  CONSTRAINT "pagos_suscripcion_dia_cobro_check" CHECK (
    "dia_cobro_anterior" IS NULL OR "dia_cobro_anterior" BETWEEN 1 AND 31
  ),
  CONSTRAINT "pagos_suscripcion_anulacion_check" CHECK (
    ("anulado" AND "motivo_anulacion" IS NOT NULL AND "anulado_por" IS NOT NULL AND "anulado_en" IS NOT NULL)
    OR (NOT "anulado" AND "motivo_anulacion" IS NULL AND "anulado_por" IS NULL AND "anulado_en" IS NULL)
  )
);
CREATE UNIQUE INDEX "pagos_suscripcion_gimnasio_id_clave_envio_key"
  ON "pagos_suscripcion" ("gimnasio_id", "clave_envio");
CREATE INDEX "pagos_suscripcion_gimnasio_id_id_idx" ON "pagos_suscripcion" ("gimnasio_id", "id");

-- ---------------------------------------------------------------------------
-- RLS. Escribe solo el superadmin, y solo sobre el gimnasio fijado en el contexto. Cada
-- gimnasio puede leer lo suyo (para su futura sección "Mi suscripción"); el superadmin, todo.
-- ---------------------------------------------------------------------------
ALTER TABLE "planes_comerciales" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "planes_comerciales_lectura" ON "planes_comerciales" FOR SELECT TO corexa_aplicacion
  USING (
    app_es_superadmin()
    OR "id" IN (SELECT s."plan_id" FROM "suscripciones" s WHERE s."gimnasio_id" = app_gimnasio_id())
  );
CREATE POLICY "planes_comerciales_alta" ON "planes_comerciales" FOR INSERT TO corexa_aplicacion
  WITH CHECK (app_es_superadmin());
CREATE POLICY "planes_comerciales_cambios" ON "planes_comerciales" FOR UPDATE TO corexa_aplicacion
  USING (app_es_superadmin()) WITH CHECK (app_es_superadmin());
GRANT SELECT, INSERT ON "planes_comerciales" TO corexa_aplicacion;
GRANT UPDATE ("nombre", "precio_mensual", "tope_socios", "activo", "actualizado_en")
  ON "planes_comerciales" TO corexa_aplicacion;

ALTER TABLE "suscripciones" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "suscripciones_lectura" ON "suscripciones" FOR SELECT TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id() OR app_es_superadmin());
CREATE POLICY "suscripciones_alta" ON "suscripciones" FOR INSERT TO corexa_aplicacion
  WITH CHECK (app_es_superadmin() AND "gimnasio_id" = app_gimnasio_id());
CREATE POLICY "suscripciones_cambios" ON "suscripciones" FOR UPDATE TO corexa_aplicacion
  USING (app_es_superadmin() AND "gimnasio_id" = app_gimnasio_id())
  WITH CHECK (app_es_superadmin() AND "gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "suscripciones" TO corexa_aplicacion;
GRANT UPDATE ("plan_id", "precio_mensual", "motivo_precio", "prueba_hasta", "vigente_hasta",
              "dia_cobro", "suspendida_en", "motivo_suspension", "cancelada_en",
              "motivo_cancelacion", "referido_por_id", "notas", "actualizado_en")
  ON "suscripciones" TO corexa_aplicacion;

ALTER TABLE "pagos_suscripcion" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "pagos_suscripcion_lectura" ON "pagos_suscripcion" FOR SELECT TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id() OR app_es_superadmin());
CREATE POLICY "pagos_suscripcion_alta" ON "pagos_suscripcion" FOR INSERT TO corexa_aplicacion
  WITH CHECK (app_es_superadmin() AND "gimnasio_id" = app_gimnasio_id());
CREATE POLICY "pagos_suscripcion_cambios" ON "pagos_suscripcion" FOR UPDATE TO corexa_aplicacion
  USING (app_es_superadmin() AND "gimnasio_id" = app_gimnasio_id())
  WITH CHECK (app_es_superadmin() AND "gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "pagos_suscripcion" TO corexa_aplicacion;
GRANT UPDATE ("anulado", "motivo_anulacion", "anulado_por", "anulado_en")
  ON "pagos_suscripcion" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Uso de cada gimnasio, solo cantidades. El superadmin no puede leer las tablas de socios,
-- pagos ni asistencia de un gimnasio: esta función es lo único que le entrega, y solo cuenta.
-- No devuelve nombres, contactos ni montos.
-- ---------------------------------------------------------------------------
CREATE FUNCTION plataforma_uso_gimnasios()
RETURNS TABLE (
  gimnasio_id uuid,
  socios_total integer,
  socios_activos integer,
  al_dia integer,
  por_vencer integer,
  vencidos integer,
  morosos integer,
  congelados integer,
  planes_activos integer,
  con_correo integer,
  pagos integer,
  ultimo_pago date,
  ultima_asistencia date,
  asistencias_30d integer,
  admin_ultimo_login timestamptz,
  admin_cambio_password boolean,
  dispositivos_activos integer,
  carteles_activos integer
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_hoy date := (now() AT TIME ZONE 'America/Santiago')::date;
BEGIN
  IF NOT public.app_es_superadmin() THEN
    RAISE EXCEPTION 'solo el superadmin puede ver el uso de los gimnasios'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
  SELECT g.id,
         coalesce(e.total, 0),
         coalesce(e.activos, 0),
         coalesce(e.al_dia, 0),
         coalesce(e.por_vencer, 0),
         coalesce(e.vencidos, 0),
         coalesce(e.morosos, 0),
         coalesce(e.congelados, 0),
         (SELECT count(*)::integer FROM public.planes p WHERE p.gimnasio_id = g.id AND p.activo),
         (SELECT count(*)::integer FROM public.socios s
            WHERE s.gimnasio_id = g.id AND s.activo AND s.acepta_correo AND s.email IS NOT NULL),
         (SELECT count(*)::integer FROM public.pagos pa
            WHERE pa.gimnasio_id = g.id AND NOT pa.anulado),
         (SELECT max(pa.fecha_pago) FROM public.pagos pa
            WHERE pa.gimnasio_id = g.id AND NOT pa.anulado),
         (SELECT max(a.fecha) FROM public.asistencias a
            WHERE a.gimnasio_id = g.id AND a.anulada_en IS NULL),
         (SELECT count(*)::integer FROM public.asistencias a
            WHERE a.gimnasio_id = g.id AND a.anulada_en IS NULL AND a.fecha > v_hoy - 30),
         ad.ultimo_login,
         coalesce(ad.cambio_password, false),
         (SELECT count(*)::integer FROM public.dispositivos_asistencia d
            WHERE d.gimnasio_id = g.id AND d.revocado_en IS NULL),
         (SELECT count(*)::integer FROM public.carteles_asistencia c
            WHERE c.gimnasio_id = g.id AND c.desactivado_en IS NULL)
  FROM public.gimnasios g
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS total,
           count(*) FILTER (WHERE v.socio_activo)::integer AS activos,
           count(*) FILTER (WHERE v.socio_activo AND v.estado_cobranza = 'al_dia')::integer AS al_dia,
           count(*) FILTER (WHERE v.socio_activo AND v.estado_cobranza = 'por_vencer')::integer AS por_vencer,
           count(*) FILTER (WHERE v.socio_activo AND v.estado_cobranza = 'vencido')::integer AS vencidos,
           count(*) FILTER (WHERE v.socio_activo AND v.estado_cobranza = 'moroso')::integer AS morosos,
           count(*) FILTER (WHERE v.socio_activo AND v.estado_cobranza = 'congelado')::integer AS congelados
    FROM public.v_estado_socios v
    WHERE v.gimnasio_id = g.id
  ) e ON true
  LEFT JOIN LATERAL (
    SELECT u.ultimo_login, NOT u.debe_cambiar_password AS cambio_password
    FROM public.usuarios u
    WHERE u.gimnasio_id = g.id AND u.rol = 'admin' AND u.soporte_de IS NULL
    ORDER BY u.id
    LIMIT 1
  ) ad ON true;
END
$$;
REVOKE ALL ON FUNCTION plataforma_uso_gimnasios() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma_uso_gimnasios() TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Un gimnasio sin socios se puede eliminar, pero no si ya le pagó a la plataforma: esos pagos
-- son el registro de lo que ingresó. En ese caso se cancela o se suspende. Su suscripción
-- (sin pagos) sí se borra, y si otro gimnasio lo tenía como referido, esa marca se quita.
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
