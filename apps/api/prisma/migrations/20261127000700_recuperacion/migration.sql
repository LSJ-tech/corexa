-- ===========================================================================
-- Sprint 3: recuperación de contraseña.
--
-- `tokens_recuperacion` sigue sin permisos ni políticas para la aplicación: solo se
-- llega a ella con estas tres funciones SECURITY DEFINER, que buscan por un dato exacto
-- y devuelven lo mínimo. La base guarda el SHA-256 del token, nunca el token.
-- ===========================================================================

-- Crea un enlace para la cuenta activa con ese correo (y con su gimnasio activo) e
-- invalida los anteriores. Devuelve false si no corresponde crear ninguno.
CREATE FUNCTION recuperacion_crear_token(p_email text, p_token_hash text)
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

-- De quién es un token que todavía sirve. Sin filas si no existe, venció, ya se usó o la
-- cuenta o su gimnasio están inactivos.
CREATE FUNCTION recuperacion_buscar_token(p_token_hash text)
RETURNS TABLE (usuario_id uuid, gimnasio_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT u.id, u.gimnasio_id
  FROM public.tokens_recuperacion t
  JOIN public.usuarios u ON u.id = t.usuario_id
  LEFT JOIN public.gimnasios g ON g.id = u.gimnasio_id
  WHERE t.token_hash = p_token_hash
    AND t.usado_en IS NULL
    AND t.expira_en > now()
    AND u.activo
    AND (u.gimnasio_id IS NULL OR g.activo)
$$;

-- Marca el token como usado. Solo dentro del contexto de su dueño, y una sola vez.
CREATE FUNCTION recuperacion_consumir_token(p_token_hash text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- Mismo orden de bloqueo que al crear: primero el usuario, después sus tokens.
  PERFORM 1 FROM public.usuarios u WHERE u.id = public.app_usuario_id() FOR NO KEY UPDATE;

  UPDATE public.tokens_recuperacion t SET usado_en = now()
  FROM public.usuarios u
  WHERE u.id = t.usuario_id
    AND t.token_hash = p_token_hash
    AND t.usuario_id = public.app_usuario_id()
    AND t.usado_en IS NULL
    AND t.expira_en > now()
    AND u.activo
    AND (u.gimnasio_id IS NULL
         OR EXISTS (SELECT 1 FROM public.gimnasios g WHERE g.id = u.gimnasio_id AND g.activo));
  RETURN FOUND;
END
$$;

REVOKE ALL ON FUNCTION recuperacion_crear_token(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION recuperacion_buscar_token(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION recuperacion_consumir_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION recuperacion_crear_token(text, text) TO corexa_aplicacion;
GRANT EXECUTE ON FUNCTION recuperacion_buscar_token(text) TO corexa_aplicacion;
GRANT EXECUTE ON FUNCTION recuperacion_consumir_token(text) TO corexa_aplicacion;
