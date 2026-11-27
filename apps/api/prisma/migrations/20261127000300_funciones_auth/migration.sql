-- ===========================================================================
-- Funciones para iniciar sesión y renovar la sesión.
--
-- El login y el refresh ocurren antes de saber a qué gimnasio pertenece el usuario,
-- así que no hay contexto de RLS. Estas dos funciones SECURITY DEFINER son el único
-- acceso sin contexto: buscan por un dato exacto (correo normalizado o hash del
-- refresh token) y devuelven solo las columnas necesarias. Todo lo demás (actualizar
-- intentos, crear o revocar sesiones) se hace después con el contexto del usuario.
--
-- Corren con los permisos del dueño (el rol de migraciones). search_path fijo para
-- que nadie pueda suplantar tablas o funciones, y EXECUTE solo para la aplicación.
-- ===========================================================================

CREATE FUNCTION auth_credenciales_por_email(p_email text)
RETURNS TABLE (
  id uuid,
  gimnasio_id uuid,
  rol rol_usuario,
  password_hash text,
  activo boolean,
  debe_cambiar_password boolean,
  bloqueado_hasta timestamptz,
  gimnasio_activo boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT u.id, u.gimnasio_id, u.rol, u.password_hash, u.activo, u.debe_cambiar_password,
         u.bloqueado_hasta, g.activo
  FROM public.usuarios u
  LEFT JOIN public.gimnasios g ON g.id = u.gimnasio_id
  WHERE u.email = lower(btrim(p_email))
$$;

CREATE FUNCTION auth_sesion_por_hash(p_hash text)
RETURNS TABLE (
  id uuid,
  usuario_id uuid,
  familia_id uuid,
  expira_en timestamptz,
  revocada_en timestamptz,
  motivo_revocacion motivo_revocacion,
  gimnasio_id uuid,
  usuario_activo boolean,
  gimnasio_activo boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT s.id, s.usuario_id, s.familia_id, s.expira_en, s.revocada_en, s.motivo_revocacion,
         u.gimnasio_id, u.activo, g.activo
  FROM public.sesiones s
  JOIN public.usuarios u ON u.id = s.usuario_id
  LEFT JOIN public.gimnasios g ON g.id = u.gimnasio_id
  WHERE s.refresh_token_hash = p_hash
$$;

REVOKE ALL ON FUNCTION auth_credenciales_por_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_sesion_por_hash(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_credenciales_por_email(text) TO corexa_aplicacion;
GRANT EXECUTE ON FUNCTION auth_sesion_por_hash(text) TO corexa_aplicacion;
