-- ===========================================================================
-- Cobro en línea con Mercado Pago (diseño 2026-12-13): la cuenta del gimnasio, el enlace de
-- pago de cada socio y los cobros. La plata va directo al gimnasio; aquí solo se guarda con
-- qué cuenta se cobra, a quién y qué se calculó. Nada se borra: los enlaces se revocan y los
-- cobros cambian de estado.
-- ===========================================================================

-- Para que un cobro apunte a su pago con la llave compuesta (gimnasio_id, id): el cobro de un
-- gimnasio nunca puede quedar atado a un pago de otro. No cambia ninguna fila ni columna.
CREATE UNIQUE INDEX "pagos_gimnasio_id_id_key" ON "pagos" ("gimnasio_id", "id");

-- ---------------------------------------------------------------------------
-- La cuenta de Mercado Pago de cada gimnasio. La fila se crea al pedir la conexión (sin
-- tokens) y al desconectar los tokens vuelven a quedar nulos. Los tokens son texto ya cifrado
-- por la aplicación: la base nunca los ve en claro.
-- ---------------------------------------------------------------------------
CREATE TABLE "cuentas_cobro" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  -- Va en la URL de los avisos de Mercado Pago, que no traen sesión.
  "codigo_aviso" CHAR(22) NOT NULL DEFAULT generar_codigo_acceso(),
  "vendedor_id" VARCHAR(30),
  "access_token_cifrado" TEXT,
  "refresh_token_cifrado" TEXT,
  "token_expira_en" TIMESTAMPTZ(6),
  "encendido" BOOLEAN NOT NULL DEFAULT false,
  "conectada_por" UUID,
  "conectada_en" TIMESTAMPTZ(6),
  "desconectada_en" TIMESTAMPTZ(6),
  -- La conexión en curso: hash del nonce del state de OAuth y hasta cuándo sirve.
  "state_hash" CHAR(64),
  "state_expira_en" TIMESTAMPTZ(6),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cuentas_cobro_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "cuentas_cobro_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cuentas_cobro_conectada_por_fkey" FOREIGN KEY ("conectada_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cuentas_cobro_codigo_aviso_check" CHECK ("codigo_aviso" ~ '^[A-Za-z0-9_-]{22}$'),
  -- Solo se cobra con la cuenta conectada.
  CONSTRAINT "cuentas_cobro_encendido_check" CHECK (
    NOT "encendido"
    OR ("vendedor_id" IS NOT NULL AND "access_token_cifrado" IS NOT NULL
        AND "refresh_token_cifrado" IS NOT NULL AND "token_expira_en" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "cuentas_cobro_gimnasio_id_key" ON "cuentas_cobro" ("gimnasio_id");
CREATE UNIQUE INDEX "cuentas_cobro_codigo_aviso_key" ON "cuentas_cobro" ("codigo_aviso");

ALTER TABLE "cuentas_cobro" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "cuentas_cobro_aislamiento" ON "cuentas_cobro"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "cuentas_cobro" TO corexa_aplicacion;
-- No se pueden cambiar ni el gimnasio ni el código de los avisos.
GRANT UPDATE ("vendedor_id", "access_token_cifrado", "refresh_token_cifrado", "token_expira_en",
              "encendido", "conectada_por", "conectada_en", "desconectada_en",
              "state_hash", "state_expira_en", "actualizado_en")
  ON "cuentas_cobro" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- El enlace de pago de un socio (/pagar/<código>). El código va en el enlace que recibe el
-- socio. No se borra: se revoca.
-- ---------------------------------------------------------------------------
CREATE TABLE "enlaces_pago" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "socio_id" UUID NOT NULL,
  "codigo" CHAR(22) NOT NULL DEFAULT generar_codigo_acceso(),
  "creado_por" UUID,
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revocado_en" TIMESTAMPTZ(6),
  CONSTRAINT "enlaces_pago_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "enlaces_pago_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "enlaces_pago_gimnasio_id_socio_id_fkey" FOREIGN KEY ("gimnasio_id", "socio_id")
    REFERENCES "socios" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "enlaces_pago_creado_por_fkey" FOREIGN KEY ("creado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "enlaces_pago_codigo_check" CHECK ("codigo" ~ '^[A-Za-z0-9_-]{22}$')
);
CREATE UNIQUE INDEX "enlaces_pago_codigo_key" ON "enlaces_pago" ("codigo");
CREATE UNIQUE INDEX "enlaces_pago_gimnasio_id_id_key" ON "enlaces_pago" ("gimnasio_id", "id");
-- Un enlace activo por socio.
CREATE UNIQUE INDEX "enlaces_pago_activo_key" ON "enlaces_pago" ("socio_id")
  WHERE "revocado_en" IS NULL;

ALTER TABLE "enlaces_pago" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "enlaces_pago_aislamiento" ON "enlaces_pago"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "enlaces_pago" TO corexa_aplicacion;
GRANT UPDATE ("revocado_en") ON "enlaces_pago" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Un intento de pago en línea. Guarda lo que se calculó al abrirlo (monto, períodos,
-- vencimiento y plan base) para comprobar al confirmar que nada cambió entre medio.
-- ---------------------------------------------------------------------------
CREATE TABLE "cobros_en_linea" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "membresia_id" UUID NOT NULL,
  "enlace_id" UUID NOT NULL,
  "monto" INTEGER NOT NULL,
  "periodos" SMALLINT NOT NULL,
  "vencimiento_base" DATE NOT NULL,
  "plan_id" UUID NOT NULL,
  "estado" VARCHAR(12) NOT NULL DEFAULT 'creado',
  "motivo" VARCHAR(200),
  "preferencia_id" VARCHAR(80),
  "proveedor_pago_id" VARCHAR(40),
  "pago_id" UUID,
  "expira_en" TIMESTAMPTZ(6) NOT NULL,
  "resuelto_por" UUID,
  "resuelto_en" TIMESTAMPTZ(6),
  "nota" VARCHAR(300),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cobros_en_linea_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "cobros_en_linea_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cobros_en_linea_gimnasio_id_membresia_id_fkey" FOREIGN KEY ("gimnasio_id", "membresia_id")
    REFERENCES "membresias" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cobros_en_linea_gimnasio_id_enlace_id_fkey" FOREIGN KEY ("gimnasio_id", "enlace_id")
    REFERENCES "enlaces_pago" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cobros_en_linea_gimnasio_id_plan_id_fkey" FOREIGN KEY ("gimnasio_id", "plan_id")
    REFERENCES "planes" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cobros_en_linea_gimnasio_id_pago_id_fkey" FOREIGN KEY ("gimnasio_id", "pago_id")
    REFERENCES "pagos" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cobros_en_linea_resuelto_por_fkey" FOREIGN KEY ("resuelto_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cobros_en_linea_estado_check" CHECK (
    "estado" IN ('creado', 'aplicado', 'rechazado', 'vencido', 'por_revisar', 'resuelto')
  ),
  CONSTRAINT "cobros_en_linea_monto_check" CHECK ("monto" > 0),
  CONSTRAINT "cobros_en_linea_periodos_check" CHECK ("periodos" >= 1)
);
-- Un pago de Mercado Pago se aplica una sola vez por gimnasio (los avisos llegan repetidos).
CREATE UNIQUE INDEX "cobros_en_linea_gimnasio_id_proveedor_pago_id_key"
  ON "cobros_en_linea" ("gimnasio_id", "proveedor_pago_id");
CREATE INDEX "cobros_en_linea_gimnasio_id_membresia_id_idx"
  ON "cobros_en_linea" ("gimnasio_id", "membresia_id");
CREATE INDEX "cobros_en_linea_gimnasio_id_estado_idx" ON "cobros_en_linea" ("gimnasio_id", "estado");

ALTER TABLE "cobros_en_linea" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "cobros_en_linea_aislamiento" ON "cobros_en_linea"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "cobros_en_linea" TO corexa_aplicacion;
-- Lo que se calculó al abrir el cobro (monto, períodos, vencimiento y plan) no se cambia.
GRANT UPDATE ("estado", "motivo", "preferencia_id", "proveedor_pago_id", "pago_id",
              "resuelto_por", "resuelto_en", "nota", "actualizado_en")
  ON "cobros_en_linea" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Las páginas públicas no tienen sesión: antes de fijar el contexto solo se puede saber a
-- qué gimnasio pertenece un código.
-- ---------------------------------------------------------------------------

-- El enlace de pago vigente de un código: no revocado y de un gimnasio activo.
CREATE FUNCTION enlace_pago_por_codigo(p_codigo text)
RETURNS TABLE (id uuid, gimnasio_id uuid, socio_id uuid, gimnasio text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT e.id, e.gimnasio_id, e.socio_id, g.nombre::text
  FROM public.enlaces_pago e
  JOIN public.gimnasios g ON g.id = e.gimnasio_id
  WHERE e.codigo = p_codigo AND e.revocado_en IS NULL AND g.activo
$$;
REVOKE ALL ON FUNCTION enlace_pago_por_codigo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enlace_pago_por_codigo(text) TO corexa_aplicacion;

-- El gimnasio dueño del código de avisos de una cuenta conectada y de un gimnasio activo.
-- Sirve aunque la cuenta esté apagada: Mercado Pago puede avisar de pagos ya hechos.
CREATE FUNCTION cuenta_cobro_por_codigo_aviso(p_codigo text)
RETURNS TABLE (gimnasio_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.gimnasio_id
  FROM public.cuentas_cobro c
  JOIN public.gimnasios g ON g.id = c.gimnasio_id
  WHERE c.codigo_aviso = p_codigo AND c.vendedor_id IS NOT NULL AND g.activo
$$;
REVOKE ALL ON FUNCTION cuenta_cobro_por_codigo_aviso(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cuenta_cobro_por_codigo_aviso(text) TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Un gimnasio sin socios puede tener cuenta de cobro. Sin socios no puede haber enlaces ni
-- cobros, pero se borran igual (primero los cobros, luego los enlaces) por si algún día
-- cambia la regla de arriba.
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
