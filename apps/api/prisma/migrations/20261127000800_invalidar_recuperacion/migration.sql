-- ===========================================================================
-- Sprint 3: un enlace de recuperación deja de servir si la cuenta cambia.
--
-- Lo hace la base, para cualquier camino que cambie la contraseña, el correo o el estado.
-- Las funciones corren como el dueño de las tablas (no hace falta superusuario): la
-- aplicación sigue sin permisos sobre `tokens_recuperacion`.
-- ===========================================================================

CREATE FUNCTION invalidar_enlaces_de_usuario()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.tokens_recuperacion SET usado_en = now()
  WHERE usuario_id = NEW.id AND usado_en IS NULL;
  RETURN NULL;
END
$$;

CREATE FUNCTION invalidar_enlaces_del_gimnasio()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- Espera a quien esté creando un enlace (bloquea al usuario) para alcanzar el suyo.
  PERFORM 1 FROM public.usuarios u WHERE u.gimnasio_id = NEW.id FOR NO KEY UPDATE;

  UPDATE public.tokens_recuperacion t SET usado_en = now()
  FROM public.usuarios u
  WHERE u.id = t.usuario_id AND u.gimnasio_id = NEW.id AND t.usado_en IS NULL;
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION invalidar_enlaces_de_usuario() FROM PUBLIC;
REVOKE ALL ON FUNCTION invalidar_enlaces_del_gimnasio() FROM PUBLIC;

CREATE TRIGGER usuarios_invalidar_enlaces
  AFTER UPDATE OF password_hash, email, activo ON usuarios
  FOR EACH ROW
  WHEN (OLD.password_hash IS DISTINCT FROM NEW.password_hash
        OR OLD.email IS DISTINCT FROM NEW.email
        OR OLD.activo IS DISTINCT FROM NEW.activo)
  EXECUTE FUNCTION invalidar_enlaces_de_usuario();

CREATE TRIGGER gimnasios_invalidar_enlaces
  AFTER UPDATE OF activo ON gimnasios
  FOR EACH ROW
  WHEN (OLD.activo IS DISTINCT FROM NEW.activo)
  EXECUTE FUNCTION invalidar_enlaces_del_gimnasio();
