-- ===========================================================================
-- Bloqueo del ingreso con deuda (pedido del dueño de Cosmos, 2026-12-03).
--
-- Cada gimnasio decide si el cartel QR y el registro manual dejan de registrar el ingreso de
-- quien tiene deuda, no tiene plan o está inactivo. Nace apagado: encenderlo antes de cargar
-- y revisar a los socios dejaría afuera a quien sí pagó.
--
-- Igual que los días de aviso y de gracia, la columna la cambia una función SECURITY DEFINER
-- que solo toca el gimnasio del contexto: la aplicación no tiene UPDATE sobre "gimnasios" y
-- una política para el admin le abriría también las demás columnas. Devuelve el valor
-- anterior, para la auditoría; la fila queda bloqueada mientras dura la transacción.
-- ===========================================================================

ALTER TABLE "gimnasios"
  ADD COLUMN "bloquear_ingreso_con_deuda" BOOLEAN NOT NULL DEFAULT false;

CREATE FUNCTION guardar_bloqueo_ingreso(p_bloquear boolean)
RETURNS TABLE (bloquear_antes boolean)
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH anterior AS (
    SELECT g.id, g.bloquear_ingreso_con_deuda
    FROM public.gimnasios g
    WHERE g.id = public.app_gimnasio_id()
    FOR NO KEY UPDATE
  )
  UPDATE public.gimnasios g
  SET bloquear_ingreso_con_deuda = p_bloquear, actualizado_en = now()
  FROM anterior a
  WHERE g.id = a.id
  RETURNING a.bloquear_ingreso_con_deuda
$$;

REVOKE ALL ON FUNCTION guardar_bloqueo_ingreso(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION guardar_bloqueo_ingreso(boolean) TO corexa_aplicacion;
