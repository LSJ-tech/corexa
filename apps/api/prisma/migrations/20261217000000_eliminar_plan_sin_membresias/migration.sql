-- ===========================================================================
-- Eliminar un plan que nunca tuvo membresías. Pedido por el usuario el 2026-12-09
-- (un plan creado por error no se podía quitar, solo desactivar).
-- ===========================================================================

-- La aplicación sigue sin permiso de DELETE sobre planes. Esta función es el único borrado:
-- solo dentro del gimnasio del contexto. Que el plan "ya se usó" lo decide la propia base:
-- si cualquier membresía (vigente o terminada) lo referencia, su llave foránea impide el
-- borrado y la función devuelve 'con_historial' sin cambiar nada. Así no hay una lista de
-- tablas que se pueda quedar atrás cuando otra tabla empiece a apuntar a los planes.
CREATE FUNCTION eliminar_plan_sin_membresias(p_plan uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_gimnasio uuid := public.app_gimnasio_id();
  v_id uuid;
BEGIN
  -- Bloquea la fila: nadie puede asignar o editar el plan mientras se revisa y se borra.
  SELECT id INTO v_id
    FROM public.planes
   WHERE id = p_plan AND gimnasio_id = v_gimnasio
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'no_existe';
  END IF;

  BEGIN
    DELETE FROM public.planes WHERE id = p_plan;
  EXCEPTION WHEN restrict_violation OR foreign_key_violation THEN
    -- Las llaves de este esquema son ON DELETE RESTRICT, que lanza restrict_violation
    -- (23001); foreign_key_violation (23503) cubre una llave NO ACTION futura.
    RETURN 'con_historial';
  END;
  RETURN 'eliminado';
END
$$;

REVOKE ALL ON FUNCTION eliminar_plan_sin_membresias(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION eliminar_plan_sin_membresias(uuid) TO corexa_aplicacion;
