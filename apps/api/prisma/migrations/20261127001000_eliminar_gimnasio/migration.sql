-- ===========================================================================
-- Eliminar un gimnasio vacío (sin socios). Lo pidió el usuario el 2026-11-27.
-- ===========================================================================

-- La auditoría es inmutable y sobrevive a lo que registra: sus ids quedan como referencia
-- histórica, sin llave foránea que obligue a borrarla o modificarla.
ALTER TABLE "auditoria" DROP CONSTRAINT "auditoria_gimnasio_id_fkey";
ALTER TABLE "auditoria" DROP CONSTRAINT "auditoria_usuario_id_fkey";

-- La aplicación no tiene permiso de DELETE. Esta función es el único borrado: actúa sobre el
-- gimnasio del contexto, solo para el superadmin y solo si no tiene socios (sin socios no hay
-- membresías, pagos ni recordatorios).
CREATE FUNCTION eliminar_gimnasio_vacio() RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_gimnasio uuid := public.app_gimnasio_id();
BEGIN
  IF NOT public.app_es_superadmin() THEN
    RAISE EXCEPTION 'solo el superadmin puede eliminar gimnasios'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Bloquea la fila: nadie puede agregar un socio mientras se revisa y se borra.
  PERFORM 1 FROM public.gimnasios WHERE id = v_gimnasio FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'no_existe';
  END IF;
  IF EXISTS (SELECT 1 FROM public.socios WHERE gimnasio_id = v_gimnasio) THEN
    RETURN 'con_socios';
  END IF;

  DELETE FROM public.importaciones WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.sesiones
    WHERE usuario_id IN (SELECT id FROM public.usuarios WHERE gimnasio_id = v_gimnasio);
  DELETE FROM public.tokens_recuperacion
    WHERE usuario_id IN (SELECT id FROM public.usuarios WHERE gimnasio_id = v_gimnasio);
  DELETE FROM public.planes WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.usuarios WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.gimnasios WHERE id = v_gimnasio;
  RETURN 'eliminado';
END
$$;

REVOKE ALL ON FUNCTION eliminar_gimnasio_vacio() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION eliminar_gimnasio_vacio() TO corexa_aplicacion;
