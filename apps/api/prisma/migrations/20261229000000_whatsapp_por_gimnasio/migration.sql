-- ===========================================================================
-- WhatsApp automático (diseño 2026-12-25): la cuenta de Meta de cada gimnasio, los mensajes que
-- COREXA crea en ella y lo que Meta avisa de cada envío. Las conversaciones no se guardan.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- La función del plan comercial.
-- ---------------------------------------------------------------------------
ALTER TABLE "planes_comerciales" DROP CONSTRAINT "planes_comerciales_funciones_check";
ALTER TABLE "planes_comerciales"
  ADD CONSTRAINT "planes_comerciales_funciones_check" CHECK (
    "funciones" <@ ARRAY['cobro_en_linea', 'cobro_automatico', 'whatsapp_automatico']::text[]
  );

-- ---------------------------------------------------------------------------
-- La cuenta de WhatsApp de cada gimnasio. La fila se crea al pedir la conexión (solo con el
-- state) y al desconectar la clave y el PIN vuelven a quedar nulos. Son texto ya cifrado por la
-- aplicación: la base nunca los ve en claro. "Conectada" es conectada_en sin desconectada_en.
-- ---------------------------------------------------------------------------
CREATE TABLE "cuentas_whatsapp" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "waba_id" VARCHAR(30),
  "phone_number_id" VARCHAR(30),
  "numero_visible" VARCHAR(30),
  "token_cifrado" TEXT,
  "pin_cifrado" TEXT,
  "encendida" BOOLEAN NOT NULL DEFAULT false,
  -- Un código corto, nunca el texto de Meta.
  "problema" VARCHAR(40),
  "problema_desde" TIMESTAMPTZ(6),
  "prueba_enviada_en" TIMESTAMPTZ(6),
  "prueba_entregada_en" TIMESTAMPTZ(6),
  "conectada_por" UUID,
  "conectada_en" TIMESTAMPTZ(6),
  "desconectada_en" TIMESTAMPTZ(6),
  -- La conexión en curso: hash del nonce del state y hasta cuándo sirve.
  "state_hash" VARCHAR(64),
  "state_expira_en" TIMESTAMPTZ(6),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cuentas_whatsapp_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "cuentas_whatsapp_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cuentas_whatsapp_conectada_por_fkey" FOREIGN KEY ("conectada_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "cuentas_whatsapp_conectada_check" CHECK (
    "conectada_en" IS NULL OR "desconectada_en" IS NOT NULL
    OR ("waba_id" IS NOT NULL AND "phone_number_id" IS NOT NULL AND "token_cifrado" IS NOT NULL)
  ),
  -- Solo se envía con la cuenta conectada y una prueba que llegó.
  CONSTRAINT "cuentas_whatsapp_encendida_check" CHECK (
    NOT "encendida"
    OR ("conectada_en" IS NOT NULL AND "desconectada_en" IS NULL
        AND "phone_number_id" IS NOT NULL AND "token_cifrado" IS NOT NULL
        AND "prueba_entregada_en" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "cuentas_whatsapp_gimnasio_id_key" ON "cuentas_whatsapp" ("gimnasio_id");
-- Un número sirve a un solo gimnasio conectado. La cuenta de Meta sí puede repetirse.
CREATE UNIQUE INDEX "cuentas_whatsapp_phone_number_id_key"
  ON "cuentas_whatsapp" ("phone_number_id")
  WHERE "conectada_en" IS NOT NULL AND "desconectada_en" IS NULL;
CREATE INDEX "cuentas_whatsapp_waba_id_idx" ON "cuentas_whatsapp" ("waba_id")
  WHERE "conectada_en" IS NOT NULL AND "desconectada_en" IS NULL;

ALTER TABLE "cuentas_whatsapp" ENABLE ROW LEVEL SECURITY;
-- El usuario tiene que ser del mismo gimnasio: la llave foránea sola no lo comprueba.
CREATE POLICY "cuentas_whatsapp_aislamiento" ON "cuentas_whatsapp"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK (
    "gimnasio_id" = app_gimnasio_id()
    AND (
      "conectada_por" IS NULL
      OR EXISTS (
        SELECT 1 FROM "usuarios" u
        WHERE u."id" = "cuentas_whatsapp"."conectada_por"
          AND u."gimnasio_id" = "cuentas_whatsapp"."gimnasio_id"
      )
    )
  );
GRANT SELECT, INSERT ON "cuentas_whatsapp" TO corexa_aplicacion;
GRANT UPDATE ("waba_id", "phone_number_id", "numero_visible", "token_cifrado", "pin_cifrado",
              "encendida", "problema", "problema_desde", "prueba_enviada_en",
              "prueba_entregada_en", "conectada_por", "conectada_en", "desconectada_en",
              "state_hash", "state_expira_en", "actualizado_en")
  ON "cuentas_whatsapp" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Los mensajes que COREXA crea en la cuenta del gimnasio y Meta revisa.
-- ---------------------------------------------------------------------------
CREATE TABLE "mensajes_whatsapp" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "nombre" VARCHAR(80) NOT NULL,
  "meta_id" VARCHAR(40),
  "categoria" VARCHAR(20),
  "estado" VARCHAR(14) NOT NULL DEFAULT 'pendiente',
  "motivo" VARCHAR(80),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mensajes_whatsapp_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mensajes_whatsapp_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mensajes_whatsapp_estado_check" CHECK (
    "estado" IN ('pendiente', 'aprobado', 'rechazado', 'pausado', 'deshabilitado')
  )
);
CREATE UNIQUE INDEX "mensajes_whatsapp_gimnasio_id_nombre_key"
  ON "mensajes_whatsapp" ("gimnasio_id", "nombre");

ALTER TABLE "mensajes_whatsapp" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "mensajes_whatsapp_aislamiento" ON "mensajes_whatsapp"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "mensajes_whatsapp" TO corexa_aplicacion;
GRANT UPDATE ("meta_id", "categoria", "estado", "motivo", "actualizado_en")
  ON "mensajes_whatsapp" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Lo que Meta avisa después de recibir un envío. No se guarda si el socio lo leyó.
-- ---------------------------------------------------------------------------
ALTER TABLE "recordatorios"
  ADD COLUMN "entregado_en" TIMESTAMPTZ(6),
  ADD COLUMN "fallo_entrega" VARCHAR(40);
GRANT UPDATE ("entregado_en", "fallo_entrega") ON "recordatorios" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Los avisos de Meta no tienen sesión: antes de fijar el contexto solo se puede saber a qué
-- gimnasios pertenece un número o una cuenta. Solo conectadas y de gimnasios activos; la
-- condición es la de los índices parciales, para que los usen.
-- ---------------------------------------------------------------------------
CREATE FUNCTION gimnasio_por_numero_whatsapp(p_phone_number_id text)
RETURNS TABLE (gimnasio_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.gimnasio_id
  FROM public.cuentas_whatsapp c
  JOIN public.gimnasios g ON g.id = c.gimnasio_id
  WHERE c.phone_number_id = p_phone_number_id
    AND c.conectada_en IS NOT NULL AND c.desconectada_en IS NULL AND g.activo
$$;
REVOKE ALL ON FUNCTION gimnasio_por_numero_whatsapp(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gimnasio_por_numero_whatsapp(text) TO corexa_aplicacion;

CREATE FUNCTION gimnasios_por_cuenta_whatsapp(p_waba_id text)
RETURNS TABLE (gimnasio_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.gimnasio_id
  FROM public.cuentas_whatsapp c
  JOIN public.gimnasios g ON g.id = c.gimnasio_id
  WHERE c.waba_id = p_waba_id
    AND c.conectada_en IS NOT NULL AND c.desconectada_en IS NULL AND g.activo
$$;
REVOKE ALL ON FUNCTION gimnasios_por_cuenta_whatsapp(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gimnasios_por_cuenta_whatsapp(text) TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Eliminar un gimnasio vacío: es la función vigente (20261227000000) con esos borrados más.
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
  DELETE FROM public.avisos_corexa WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.suscripciones_push WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.solicitudes_aprobacion WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.contactos_rescate WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.codigos_datos WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.envios_datos WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.mensajes_whatsapp WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.cuentas_whatsapp WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.usuarios WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.gimnasios WHERE id = v_gimnasio;
  RETURN 'eliminado';
END
$$;
