-- ===========================================================================
-- Cambiar el rol de un usuario del gimnasio (pedido del usuario el 2026-12-04): solo el
-- superadmin, entre administrador, staff y entrenador.
-- ===========================================================================

-- La aplicación no tiene permiso para actualizar `rol` (solo correo y estado): este es el
-- único cambio de rol. Valida dentro de la base, con el usuario bloqueado: solo el
-- superadmin, solo en el gimnasio del contexto, nunca al superadmin ni al acceso de soporte,
-- y nunca deja a un gimnasio sin un administrador activo.
CREATE FUNCTION cambiar_rol_usuario(p_usuario uuid, p_rol public.rol_usuario) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_gimnasio uuid := public.app_gimnasio_id();
  v_rol public.rol_usuario;
  v_soporte uuid;
  v_otros integer;
BEGIN
  IF NOT public.app_es_superadmin() THEN
    RAISE EXCEPTION 'solo el superadmin puede cambiar roles'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_rol NOT IN ('admin', 'staff', 'entrenador') THEN
    RETURN 'rol_no_permitido';
  END IF;

  -- Bloquea a los administradores del gimnasio: dos cambios simultáneos no pueden dejarlo
  -- sin ninguno.
  PERFORM 1 FROM public.usuarios
   WHERE gimnasio_id = v_gimnasio AND rol = 'admin' AND soporte_de IS NULL
     FOR UPDATE;

  SELECT rol, soporte_de INTO v_rol, v_soporte
    FROM public.usuarios
   WHERE id = p_usuario AND gimnasio_id = v_gimnasio
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'no_existe';
  END IF;
  IF v_soporte IS NOT NULL OR v_rol = 'superadmin' THEN
    RETURN 'no_editable';
  END IF;
  IF v_rol = p_rol THEN
    RETURN 'sin_cambio';
  END IF;

  IF v_rol = 'admin' THEN
    SELECT count(*) INTO v_otros FROM public.usuarios
     WHERE gimnasio_id = v_gimnasio AND rol = 'admin' AND soporte_de IS NULL
       AND activo AND id <> p_usuario;
    IF v_otros = 0 THEN
      RETURN 'ultimo_admin';
    END IF;
  END IF;

  UPDATE public.usuarios SET rol = p_rol, actualizado_en = now() WHERE id = p_usuario;
  RETURN 'cambiado';
END
$$;

REVOKE ALL ON FUNCTION cambiar_rol_usuario(uuid, public.rol_usuario) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cambiar_rol_usuario(uuid, public.rol_usuario) TO corexa_aplicacion;
