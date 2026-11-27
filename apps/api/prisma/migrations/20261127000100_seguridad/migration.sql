-- ===========================================================================
-- Seguridad multi-tenant: contexto por transacción, RLS y permisos.
--
-- El grupo corexa_aplicacion lo crea `pnpm db:preparar` (scripts/preparar-bd.ts).
-- El rol de login de la API es miembro de ese grupo. No es dueño de ninguna tabla
-- y no tiene BYPASSRLS, así que todas estas políticas se le aplican siempre.
--
-- La API fija el contexto dentro de cada transacción con
--   set_config('app.usuario_id', ..., true) y set_config('app.gimnasio_id', ..., true)
-- (el `true` lo limita a la transacción). Sin contexto, las políticas no dejan ver
-- ni escribir nada.
--
-- Los permisos (GRANT) se dan solo para lo que la API usa hoy. Cada sprint agrega
-- los que necesita. Nunca se concede DELETE sobre tablas de negocio ni UPDATE de
-- gimnasio_id: un registro no puede cambiar de gimnasio.
-- ===========================================================================

-- Contexto de la transacción. Si la variable no está fijada (o quedó vacía en una
-- conexión reutilizada del pool), devuelven NULL y las comparaciones no calzan.
CREATE FUNCTION app_gimnasio_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.gimnasio_id', true), '')::uuid $$;

CREATE FUNCTION app_usuario_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.usuario_id', true), '')::uuid $$;

-- ---------------------------------------------------------------------------
-- gimnasios: cada gimnasio ve solo su propia fila.
-- ---------------------------------------------------------------------------
ALTER TABLE "gimnasios" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "gimnasios_aislamiento" ON "gimnasios" TO corexa_aplicacion
  USING ("id" = app_gimnasio_id())
  WITH CHECK ("id" = app_gimnasio_id());
GRANT SELECT ON "gimnasios" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- usuarios: los de su gimnasio, o la propia fila (el superadmin no tiene gimnasio).
-- ---------------------------------------------------------------------------
ALTER TABLE "usuarios" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "usuarios_aislamiento" ON "usuarios" TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id() OR "id" = app_usuario_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id() OR "id" = app_usuario_id());
GRANT SELECT ON "usuarios" TO corexa_aplicacion;
GRANT UPDATE ("nombre", "password_hash", "debe_cambiar_password", "ultimo_login",
              "intentos_fallidos", "bloqueado_hasta", "actualizado_en")
  ON "usuarios" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- sesiones: cada usuario solo ve y modifica sus propias sesiones.
-- ---------------------------------------------------------------------------
ALTER TABLE "sesiones" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "sesiones_del_usuario" ON "sesiones" TO corexa_aplicacion
  USING ("usuario_id" = app_usuario_id())
  WITH CHECK ("usuario_id" = app_usuario_id());
GRANT SELECT, INSERT ON "sesiones" TO corexa_aplicacion;
GRANT UPDATE ("revocada_en", "motivo_revocacion", "reemplazada_por")
  ON "sesiones" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- tokens_recuperacion: RLS activo y sin políticas ni permisos. Queda inaccesible
-- para la aplicación hasta el Sprint 3 (recuperación de contraseña).
-- ---------------------------------------------------------------------------
ALTER TABLE "tokens_recuperacion" ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- planes, socios y membresias: aislamiento por gimnasio.
-- ---------------------------------------------------------------------------
ALTER TABLE "planes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "planes_aislamiento" ON "planes" TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "planes" TO corexa_aplicacion;
GRANT UPDATE ("nombre", "precio", "duracion_dias", "activo", "actualizado_en")
  ON "planes" TO corexa_aplicacion;

ALTER TABLE "socios" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "socios_aislamiento" ON "socios" TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "socios" TO corexa_aplicacion;
GRANT UPDATE ("rut", "nombre", "apellido", "telefono", "email", "fecha_nacimiento",
              "acepta_whatsapp", "acepta_whatsapp_en", "acepta_correo", "acepta_correo_en",
              "activo", "actualizado_en")
  ON "socios" TO corexa_aplicacion;

ALTER TABLE "membresias" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "membresias_aislamiento" ON "membresias" TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK ("gimnasio_id" = app_gimnasio_id());
GRANT SELECT, INSERT ON "membresias" TO corexa_aplicacion;
GRANT UPDATE ("plan_id", "inicio", "vencimiento", "estado", "actualizado_en")
  ON "membresias" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- auditoria: inmutable (solo INSERT y SELECT). Cada gimnasio lee lo suyo. Los
-- registros sin gimnasio (acciones globales) solo se insertan sin contexto de gimnasio.
-- Nota: un INSERT ... RETURNING de un registro global no pasa la política de lectura;
-- la API los inserta sin RETURNING.
-- ---------------------------------------------------------------------------
ALTER TABLE "auditoria" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auditoria_lectura" ON "auditoria" FOR SELECT TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id());
CREATE POLICY "auditoria_registro" ON "auditoria" FOR INSERT TO corexa_aplicacion
  WITH CHECK ("gimnasio_id" = app_gimnasio_id()
              OR ("gimnasio_id" IS NULL AND app_gimnasio_id() IS NULL));
GRANT SELECT, INSERT ON "auditoria" TO corexa_aplicacion;
