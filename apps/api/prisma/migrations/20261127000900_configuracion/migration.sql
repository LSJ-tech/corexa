-- ===========================================================================
-- Sprint 3: el admin cambia los días de aviso y de gracia de su gimnasio.
--
-- No se agrega una política UPDATE para el admin: los permisos por columna son del rol
-- de toda la aplicación (que ya puede actualizar nombre, teléfono, RUT y activo para el
-- superadmin), así que esa política le abriría también esas columnas. En su lugar, una
-- función SECURITY DEFINER cambia solo dias_aviso y dias_gracia, y solo del gimnasio
-- del contexto. Los rangos los exigen los CHECK de la tabla.
--
-- Devuelve los valores anteriores, para la auditoría; la fila queda bloqueada mientras
-- dura la transacción, así que dos cambios simultáneos no anotan un "antes" viejo. Sin
-- gimnasio en el contexto no cambia nada y no devuelve filas.
-- ===========================================================================

CREATE FUNCTION guardar_configuracion(p_dias_aviso integer, p_dias_gracia integer)
RETURNS TABLE (dias_aviso_antes smallint, dias_gracia_antes smallint)
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH anterior AS (
    SELECT g.id, g.dias_aviso, g.dias_gracia
    FROM public.gimnasios g
    WHERE g.id = public.app_gimnasio_id()
    FOR NO KEY UPDATE
  )
  UPDATE public.gimnasios g
  SET dias_aviso = p_dias_aviso, dias_gracia = p_dias_gracia, actualizado_en = now()
  FROM anterior a
  WHERE g.id = a.id
  RETURNING a.dias_aviso, a.dias_gracia
$$;

REVOKE ALL ON FUNCTION guardar_configuracion(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION guardar_configuracion(integer, integer) TO corexa_aplicacion;
