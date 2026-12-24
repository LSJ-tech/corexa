-- ===========================================================================
-- Botón para pagar COREXA (diseño 2026-12-24): la cuenta de Mercado Pago de la plataforma, los
-- cobros de la mensualidad de cada gimnasio y el contexto `app.corexa`, que solo usa el módulo
-- pago-corexa del servidor para escribir lo que hasta ahora solo escribía el superadmin.
-- ===========================================================================

CREATE FUNCTION app_es_corexa() RETURNS boolean
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT coalesce(current_setting('app.corexa', true), '') = 'si' $$;

-- ---------------------------------------------------------------------------
-- Un pago en línea no lo registra ninguna persona: `registrado_por` queda vacío solo en ese
-- caso. El índice (gimnasio_id, id) permite que un cobro apunte a su pago con la llave
-- compuesta, así nunca queda atado al pago de otro gimnasio.
-- ---------------------------------------------------------------------------
ALTER TABLE "pagos_suscripcion" ALTER COLUMN "registrado_por" DROP NOT NULL;
ALTER TABLE "pagos_suscripcion" ADD COLUMN "en_linea" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "pagos_suscripcion"
  ADD CONSTRAINT "pagos_suscripcion_en_linea_check" CHECK ("en_linea" = ("registrado_por" IS NULL));
CREATE UNIQUE INDEX "pagos_suscripcion_gimnasio_id_id_key" ON "pagos_suscripcion" ("gimnasio_id", "id");
-- El índice único cubre las mismas columnas que el anterior, que sobra.
DROP INDEX "pagos_suscripcion_gimnasio_id_id_idx";

-- ---------------------------------------------------------------------------
-- La cuenta de Mercado Pago donde COREXA recibe los pagos. Es de la plataforma, no de un
-- gimnasio (excepción justificada de CLAUDE.md §6.1): una sola fila. Los tokens llegan ya
-- cifrados por la aplicación.
-- ---------------------------------------------------------------------------
CREATE TABLE "cuenta_corexa" (
  "id" SMALLINT NOT NULL DEFAULT 1,
  "vendedor_id" VARCHAR(30),
  "access_token_cifrado" TEXT,
  "refresh_token_cifrado" TEXT,
  "token_expira_en" TIMESTAMPTZ(6),
  -- Va en la URL de los avisos de Mercado Pago, que no traen sesión.
  "codigo_aviso" CHAR(22) NOT NULL DEFAULT generar_codigo_acceso(),
  "encendido" BOOLEAN NOT NULL DEFAULT false,
  "renovacion_fallida_en" TIMESTAMPTZ(6),
  "conectada_por" UUID,
  "conectada_en" TIMESTAMPTZ(6),
  -- La conexión en curso: hash del nonce del state de OAuth y hasta cuándo sirve.
  "state_hash" CHAR(64),
  "state_expira_en" TIMESTAMPTZ(6),
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cuenta_corexa_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "cuenta_corexa_una_sola_check" CHECK ("id" = 1),
  CONSTRAINT "cuenta_corexa_conectada_por_fkey" FOREIGN KEY ("conectada_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cuenta_corexa_codigo_aviso_check" CHECK ("codigo_aviso" ~ '^[A-Za-z0-9_-]{22}$'),
  -- Solo se cobra con la cuenta conectada.
  CONSTRAINT "cuenta_corexa_encendido_check" CHECK (
    NOT "encendido"
    OR ("vendedor_id" IS NOT NULL AND "access_token_cifrado" IS NOT NULL
        AND "refresh_token_cifrado" IS NOT NULL AND "token_expira_en" IS NOT NULL)
  )
);

ALTER TABLE "cuenta_corexa" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "cuenta_corexa_acceso" ON "cuenta_corexa" TO corexa_aplicacion
  USING (app_es_superadmin() OR app_es_corexa())
  WITH CHECK (app_es_superadmin() OR app_es_corexa());
GRANT SELECT, INSERT ON "cuenta_corexa" TO corexa_aplicacion;
-- No se puede cambiar el código de los avisos.
GRANT UPDATE ("vendedor_id", "access_token_cifrado", "refresh_token_cifrado", "token_expira_en",
              "encendido", "renovacion_fallida_en", "conectada_por", "conectada_en",
              "state_hash", "state_expira_en", "actualizado_en")
  ON "cuenta_corexa" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Un intento de pago de la mensualidad. Guarda lo que se mostró al abrirlo (monto y fechas)
-- para comprobar al confirmar que nada cambió entre medio. No se borra: cambia de estado.
-- ---------------------------------------------------------------------------
CREATE TABLE "cobros_corexa" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "monto" INTEGER NOT NULL,
  -- El día en que se abrió.
  "fecha" DATE NOT NULL,
  -- El `vigente_hasta` de la suscripción en ese momento; nulo antes del primer pago.
  "vigente_desde" DATE,
  "cubre_hasta" DATE NOT NULL,
  "estado" VARCHAR(12) NOT NULL DEFAULT 'creado',
  "motivo" VARCHAR(200),
  "preferencia_id" VARCHAR(80),
  "url_pago" VARCHAR(500),
  "proveedor_pago_id" VARCHAR(40),
  "pago_id" UUID,
  "expira_en" TIMESTAMPTZ(6) NOT NULL,
  "creado_por" UUID NOT NULL,
  "resuelto_por" UUID,
  "resuelto_en" TIMESTAMPTZ(6),
  "nota" VARCHAR(300),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cobros_corexa_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "cobros_corexa_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cobros_corexa_gimnasio_id_pago_id_fkey" FOREIGN KEY ("gimnasio_id", "pago_id")
    REFERENCES "pagos_suscripcion" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cobros_corexa_creado_por_fkey" FOREIGN KEY ("creado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cobros_corexa_resuelto_por_fkey" FOREIGN KEY ("resuelto_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cobros_corexa_estado_check" CHECK (
    "estado" IN ('creado', 'aplicado', 'rechazado', 'vencido', 'por_revisar', 'resuelto')
  ),
  CONSTRAINT "cobros_corexa_monto_check" CHECK ("monto" > 0),
  CONSTRAINT "cobros_corexa_aplicado_check" CHECK ("estado" <> 'aplicado' OR "pago_id" IS NOT NULL),
  CONSTRAINT "cobros_corexa_resuelto_check" CHECK (
    "estado" <> 'resuelto' OR ("resuelto_por" IS NOT NULL AND "nota" IS NOT NULL)
  )
);
-- La cuenta es una sola: un pago de Mercado Pago pertenece a un solo cobro.
CREATE UNIQUE INDEX "cobros_corexa_proveedor_pago_id_key" ON "cobros_corexa" ("proveedor_pago_id");
CREATE UNIQUE INDEX "cobros_corexa_pago_id_key" ON "cobros_corexa" ("pago_id");
CREATE INDEX "cobros_corexa_gimnasio_id_id_idx" ON "cobros_corexa" ("gimnasio_id", "id");
-- Lo que todavía hay que mirar.
CREATE INDEX "cobros_corexa_pendientes_idx" ON "cobros_corexa" ("gimnasio_id", "estado")
  WHERE "estado" IN ('creado', 'rechazado', 'por_revisar');

ALTER TABLE "cobros_corexa" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "cobros_corexa_lectura" ON "cobros_corexa" FOR SELECT TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id() OR app_es_superadmin() OR app_es_corexa());
CREATE POLICY "cobros_corexa_alta" ON "cobros_corexa" FOR INSERT TO corexa_aplicacion
  WITH CHECK ((app_es_corexa() OR app_es_superadmin()) AND "gimnasio_id" = app_gimnasio_id());
CREATE POLICY "cobros_corexa_cambios" ON "cobros_corexa" FOR UPDATE TO corexa_aplicacion
  USING ((app_es_corexa() OR app_es_superadmin()) AND "gimnasio_id" = app_gimnasio_id())
  WITH CHECK ((app_es_corexa() OR app_es_superadmin()) AND "gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "cobros_corexa" TO corexa_aplicacion;
-- No cambian ni el gimnasio, ni el monto, ni las fechas, ni quién lo abrió.
GRANT UPDATE ("estado", "motivo", "preferencia_id", "url_pago", "proveedor_pago_id", "pago_id",
              "resuelto_por", "resuelto_en", "nota", "actualizado_en")
  ON "cobros_corexa" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Lo que el contexto corexa puede además de lo de arriba: registrar un pago en línea (nunca
-- anularlo) y extender la suscripción, siempre del gimnasio de su contexto. Las políticas del
-- superadmin no cambian: estas se suman.
-- ---------------------------------------------------------------------------
CREATE POLICY "pagos_suscripcion_alta_en_linea" ON "pagos_suscripcion" FOR INSERT TO corexa_aplicacion
  WITH CHECK (app_es_corexa() AND "en_linea" AND "gimnasio_id" = app_gimnasio_id());
CREATE POLICY "suscripciones_cambios_corexa" ON "suscripciones" FOR UPDATE TO corexa_aplicacion
  USING (app_es_corexa() AND "gimnasio_id" = app_gimnasio_id())
  WITH CHECK (app_es_corexa() AND "gimnasio_id" = app_gimnasio_id());

-- ---------------------------------------------------------------------------
-- Un gimnasio con cobros de COREXA no se elimina: pueden terminar en un pago. Es la función
-- vigente (20261220000000) con esa comprobación más.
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
  IF EXISTS (SELECT 1 FROM public.cobros_corexa WHERE gimnasio_id = v_gimnasio) THEN
    RETURN 'con_pagos';
  END IF;

  DELETE FROM public.cobros_en_linea WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.suscripciones_cobro WHERE gimnasio_id = v_gimnasio;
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
