-- ===========================================================================
-- Eliminar un usuario sin actividad: ahora también el entrenador, además del staff.
-- Misma función y mismas garantías que `20261208000000_eliminar_usuario_sin_actividad`;
-- solo cambia qué roles se pueden quitar. Va en una migración aparte porque el valor
-- 'entrenador' recién existe una vez confirmada la migración anterior.
-- ===========================================================================
CREATE OR REPLACE FUNCTION eliminar_usuario_sin_actividad(p_usuario uuid) RETURNS text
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
  -- Nunca el administrador, el acceso de soporte ni el superadmin.
  IF v_rol NOT IN ('staff', 'entrenador') OR v_soporte IS NOT NULL THEN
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
