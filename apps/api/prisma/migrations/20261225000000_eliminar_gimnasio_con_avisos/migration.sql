-- ===========================================================================
-- Un gimnasio vacío con avisos al celular o solicitudes de aprobación también se elimina: antes
-- la llave foránea lo impedía (500). Es la función vigente (20261224000100) con esos dos
-- borrados más.
-- ===========================================================================
CREATE OR REPLACE FUNCTION eliminar_gimnasio_vacio() RETURNS text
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
  IF EXISTS (SELECT 1 FROM public.pagos_suscripcion WHERE gimnasio_id = v_gimnasio) THEN
    RETURN 'con_pagos';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cobros_corexa WHERE gimnasio_id = v_gimnasio) THEN
    RETURN 'con_pagos';
  END IF;

  DELETE FROM public.cobros_en_linea WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.suscripciones_cobro WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.enlaces_pago WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.cuentas_cobro WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.dispositivos_asistencia WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.carteles_asistencia WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.importaciones WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.avisos_pago_suscripcion WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.solicitudes_plan WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.aceptaciones_terminos WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.sesiones
    WHERE usuario_id IN (SELECT id FROM public.usuarios WHERE gimnasio_id = v_gimnasio);
  DELETE FROM public.tokens_recuperacion
    WHERE usuario_id IN (SELECT id FROM public.usuarios WHERE gimnasio_id = v_gimnasio);
  UPDATE public.suscripciones SET referido_por_id = NULL WHERE referido_por_id = v_gimnasio;
  DELETE FROM public.suscripciones WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.planes WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.avisos_corexa WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.suscripciones_push WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.solicitudes_aprobacion WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.usuarios WHERE gimnasio_id = v_gimnasio;
  DELETE FROM public.gimnasios WHERE id = v_gimnasio;
  RETURN 'eliminado';
END
$$;
