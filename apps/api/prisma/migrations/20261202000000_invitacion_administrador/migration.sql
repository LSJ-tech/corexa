-- Enlace con que un administrador nuevo crea su contraseña. Igual al de recuperación, pero
-- dura 72 horas: quien lo recibe no lo pidió y puede tardar en abrir su correo. Lo invalidan
-- los mismos cambios (otro enlace, contraseña, correo o estado). Solo agrega una función.
CREATE FUNCTION recuperacion_crear_invitacion(p_email text, p_token_hash text)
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
  VALUES (v_usuario, p_token_hash, now() + interval '72 hours');
  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION recuperacion_crear_invitacion(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION recuperacion_crear_invitacion(text, text) TO corexa_aplicacion;
