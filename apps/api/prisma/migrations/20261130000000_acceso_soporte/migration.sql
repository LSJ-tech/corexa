-- ===========================================================================
-- Acceso de soporte del superadmin (diseño 2026-11-28): un usuario "Soporte COREXA"
-- por gimnasio, ligado al superadmin que lo usa.
-- ===========================================================================

ALTER TABLE "usuarios" ADD COLUMN "soporte_de" UUID;
ALTER TABLE "usuarios"
  ADD CONSTRAINT "usuarios_soporte_de_fkey" FOREIGN KEY ("soporte_de")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "usuarios_soporte_check" CHECK (
    "soporte_de" IS NULL OR ("rol" = 'admin' AND "gimnasio_id" IS NOT NULL)
  );
CREATE UNIQUE INDEX "usuarios_gimnasio_id_soporte_de_key"
  ON "usuarios" ("gimnasio_id", "soporte_de");

-- La aplicación solo crea usuarios de soporte con el contexto de superadmin (no tiene
-- permiso de UPDATE sobre la columna). Sin contexto, RLS ya impide insertar.
CREATE FUNCTION usuarios_validar_soporte() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.soporte_de IS NOT NULL
     AND coalesce(current_setting('app.usuario_id', true), '') <> ''
     AND NOT public.app_es_superadmin() THEN
    RAISE EXCEPTION 'solo el superadmin puede crear usuarios de soporte'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER usuarios_validar_soporte
  BEFORE INSERT ON "usuarios"
  FOR EACH ROW EXECUTE FUNCTION usuarios_validar_soporte();

-- Un usuario de soporte no recupera contraseña: no tiene una que nadie conozca.
CREATE OR REPLACE FUNCTION recuperacion_crear_token(p_email text, p_token_hash text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_usuario uuid;
BEGIN
  -- El bloqueo del usuario pone en fila dos solicitudes simultáneas: queda un solo enlace.
  SELECT u.id INTO v_usuario
  FROM public.usuarios u
  WHERE u.email = lower(btrim(p_email))
    AND u.activo
    AND u.soporte_de IS NULL
    AND (u.gimnasio_id IS NULL
         OR EXISTS (SELECT 1 FROM public.gimnasios g WHERE g.id = u.gimnasio_id AND g.activo))
  FOR NO KEY UPDATE OF u;
  IF v_usuario IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.tokens_recuperacion SET usado_en = now()
  WHERE usuario_id = v_usuario AND usado_en IS NULL;

  INSERT INTO public.tokens_recuperacion (usuario_id, token_hash, expira_en)
  VALUES (v_usuario, p_token_hash, now() + interval '30 minutes');
  RETURN true;
END
$$;
