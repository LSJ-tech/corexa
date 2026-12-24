-- ===========================================================================
-- Avisos de COREXA (diseño 2026-12-24): los correos a los gimnasios antes de que venza su
-- mensualidad y los ajustes que los encienden y dicen a quién alertar de las fallas.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Un correo a un administrador de un gimnasio. La llave única hace que salga una sola vez por
-- usuario, tipo y fecha. No se borra: cambia de estado.
-- ---------------------------------------------------------------------------
CREATE TABLE "avisos_corexa" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "usuario_id" UUID NOT NULL,
  "tipo" VARCHAR(12) NOT NULL,
  -- El vencimiento o el fin de la prueba al que se refiere.
  "fecha" DATE NOT NULL,
  "estado" VARCHAR(10) NOT NULL DEFAULT 'pendiente',
  "intentos" SMALLINT NOT NULL DEFAULT 0,
  "reintentable" BOOLEAN NOT NULL DEFAULT false,
  -- El día de Chile del último intento.
  "intentado_el" DATE,
  "error" VARCHAR(300),
  "proveedor_mensaje_id" VARCHAR(200),
  "enviado_en" TIMESTAMPTZ(6),
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "avisos_corexa_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "avisos_corexa_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "avisos_corexa_usuario_id_fkey" FOREIGN KEY ("usuario_id")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "avisos_corexa_tipo_check" CHECK ("tipo" IN ('por_vencer', 'vencimiento', 'prueba')),
  CONSTRAINT "avisos_corexa_estado_check" CHECK (
    "estado" IN ('pendiente', 'enviando', 'enviado', 'fallido')
  )
);
CREATE UNIQUE INDEX "avisos_corexa_usuario_id_tipo_fecha_key"
  ON "avisos_corexa" ("usuario_id", "tipo", "fecha");
CREATE INDEX "avisos_corexa_gimnasio_id_id_idx" ON "avisos_corexa" ("gimnasio_id", "id");

ALTER TABLE "avisos_corexa" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "avisos_corexa_lectura" ON "avisos_corexa" FOR SELECT TO corexa_aplicacion
  USING (app_es_superadmin() OR (app_es_corexa() AND "gimnasio_id" = app_gimnasio_id()));
-- Solo escribe el contexto corexa, en su gimnasio y para un usuario de ese gimnasio (la llave
-- foránea sola no lo comprueba).
CREATE POLICY "avisos_corexa_alta" ON "avisos_corexa" FOR INSERT TO corexa_aplicacion
  WITH CHECK (
    app_es_corexa() AND "gimnasio_id" = app_gimnasio_id()
    AND EXISTS (
      SELECT 1 FROM "usuarios" u
      WHERE u."id" = "avisos_corexa"."usuario_id"
        AND u."gimnasio_id" = "avisos_corexa"."gimnasio_id"
    )
  );
CREATE POLICY "avisos_corexa_cambios" ON "avisos_corexa" FOR UPDATE TO corexa_aplicacion
  USING (app_es_corexa() AND "gimnasio_id" = app_gimnasio_id())
  WITH CHECK (
    app_es_corexa() AND "gimnasio_id" = app_gimnasio_id()
    AND EXISTS (
      SELECT 1 FROM "usuarios" u
      WHERE u."id" = "avisos_corexa"."usuario_id"
        AND u."gimnasio_id" = "avisos_corexa"."gimnasio_id"
    )
  );
GRANT SELECT, INSERT ON "avisos_corexa" TO corexa_aplicacion;
-- Sin DELETE y sin cambiar el gimnasio, el usuario, el tipo ni la fecha.
GRANT UPDATE ("estado", "intentos", "reintentable", "intentado_el", "error",
              "proveedor_mensaje_id", "enviado_en", "actualizado_en")
  ON "avisos_corexa" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Ajustes nuevos: `avisos_vencimiento` (`si` o `no`) y `correo_alertas` (vacío = sin correo). No
-- se insertan filas: que falten vale por apagado y sin correo. Un gimnasio solo lee los ajustes
-- que necesita; el correo para alertas y el interruptor son de la plataforma.
-- ---------------------------------------------------------------------------
ALTER TABLE "ajustes_plataforma" DROP CONSTRAINT "ajustes_plataforma_clave_check";
ALTER TABLE "ajustes_plataforma" ADD CONSTRAINT "ajustes_plataforma_clave_check"
  CHECK ("clave" IN ('datos_transferencia', 'datos_proveedor', 'dia_cobro',
                     'avisos_vencimiento', 'correo_alertas'));

DROP POLICY "ajustes_plataforma_lectura" ON "ajustes_plataforma";
CREATE POLICY "ajustes_plataforma_lectura" ON "ajustes_plataforma" FOR SELECT TO corexa_aplicacion
  USING (
    app_es_superadmin() OR app_es_corexa()
    OR (app_gimnasio_id() IS NOT NULL
        AND "clave" IN ('datos_transferencia', 'datos_proveedor', 'dia_cobro'))
  );

-- ---------------------------------------------------------------------------
-- Un gimnasio vacío con avisos también se elimina: se borran con él. Es la función vigente
-- (20261224000000) con ese borrado más.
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
  DELETE FROM public.usuarios WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.gimnasios WHERE id = v_gimnasio;
  RETURN 'eliminado';
END
$$;
