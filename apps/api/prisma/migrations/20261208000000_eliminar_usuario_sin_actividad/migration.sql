-- ===========================================================================
-- Eliminar un usuario staff que no ha hecho nada. Pedido por el usuario el 2026-12-04
-- (un staff creado en el gimnasio equivocado no se podía quitar, solo desactivar).
-- ===========================================================================

-- La aplicación sigue sin permiso de DELETE. Esta función es el único borrado de usuarios:
-- solo el superadmin, solo dentro del gimnasio del contexto y solo para un usuario staff.
-- "Sin actividad" lo decide la propia base: si cualquier tabla guarda a este usuario como
-- autor (pagos, membresías, ingresos, carteles, importaciones, aceptaciones...), su llave
-- foránea impide el borrado y la función devuelve 'con_actividad' sin cambiar nada. Así no
-- hay una lista de tablas que se pueda quedar atrás cuando se agreguen más.
CREATE FUNCTION eliminar_usuario_sin_actividad(p_usuario uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_gimnasio uuid := public.app_gimnasio_id();
  v_rol public.rol_usuario;
  v_soporte uuid;
BEGIN
  IF NOT public.app_es_superadmin() THEN
    RAISE EXCEPTION 'solo el superadmin puede eliminar usuarios'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Bloquea la fila: nadie puede usar o editar al usuario mientras se revisa y se borra.
  SELECT rol, soporte_de INTO v_rol, v_soporte
    FROM public.usuarios
   WHERE id = p_usuario AND gimnasio_id = v_gimnasio
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'no_existe';
  END IF;
  IF v_rol <> 'staff' OR v_soporte IS NOT NULL THEN
    RETURN 'no_es_staff';
  END IF;

  BEGIN
    DELETE FROM public.sesiones WHERE usuario_id = p_usuario;
    DELETE FROM public.tokens_recuperacion WHERE usuario_id = p_usuario;
    DELETE FROM public.usuarios WHERE id = p_usuario;
  EXCEPTION WHEN restrict_violation OR foreign_key_violation THEN
    -- Las llaves de este esquema son ON DELETE RESTRICT, que lanza restrict_violation
    -- (23001); foreign_key_violation (23503) cubre una llave NO ACTION futura.
    -- Al salir del bloque se deshace todo lo anterior, también las sesiones.
    RETURN 'con_actividad';
  END;
  RETURN 'eliminado';
END
$$;

REVOKE ALL ON FUNCTION eliminar_usuario_sin_actividad(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION eliminar_usuario_sin_actividad(uuid) TO corexa_aplicacion;
