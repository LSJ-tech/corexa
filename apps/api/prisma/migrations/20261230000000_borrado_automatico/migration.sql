-- ===========================================================================
-- Borrado automático de datos antiguos (diseño 2026-12-27): sesiones e IP, bitácora y correo del
-- cobro automático. Los plazos van escritos aquí y no son parámetros: ningún error de la
-- aplicación puede pedir "borra lo de ayer", y la aplicación sigue sin permiso para borrar.
-- Las ejecutan la tarea programada y el servidor, sin contexto de gimnasio. Cada plazo vence una
-- hora antes: el servidor purga cada hora y así no se pasa nunca.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Para no recorrer toda la tabla en cada pasada. El parcial deja a mano solo las filas que aún
-- tienen IP; Prisma no lo declara.
-- ---------------------------------------------------------------------------
CREATE INDEX "sesiones_creado_en_idx" ON "sesiones"("creado_en");
CREATE INDEX "auditoria_creado_en_idx" ON "auditoria"("creado_en");
CREATE INDEX "auditoria_con_ip_idx" ON "auditoria"("creado_en") WHERE "datos" ? 'ip';

-- ---------------------------------------------------------------------------
-- Sesiones e IP, a los 6 meses. Las sesiones van en una sola instrucción: cada una apunta a la
-- que la reemplazó y así nunca queda una apuntando a otra borrada. Una vigente no se toca.
-- ---------------------------------------------------------------------------
CREATE FUNCTION purgar_sesiones_antiguas()
RETURNS TABLE (sesiones integer, ips integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_limite timestamptz := now() - (interval '6 months' - interval '1 hour');
BEGIN
  DELETE FROM public.sesiones s
  WHERE s.creado_en <= v_limite
    AND NOT (s.revocada_en IS NULL AND s.expira_en > now());
  GET DIAGNOSTICS sesiones = ROW_COUNT;

  UPDATE public.auditoria a SET datos = a.datos - 'ip'
  WHERE a.datos ? 'ip' AND a.creado_en <= v_limite;
  GET DIAGNOSTICS ips = ROW_COUNT;

  RETURN NEXT;
END
$$;
REVOKE ALL ON FUNCTION purgar_sesiones_antiguas() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purgar_sesiones_antiguas() TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Bitácora, a los 2 años. La activación y los montos del cobro automático se conservan: el
-- sistema los consulta y sin ellos un cobro podría volver a un precio anterior.
-- ---------------------------------------------------------------------------
CREATE FUNCTION purgar_auditoria_antigua() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_n integer;
BEGIN
  DELETE FROM public.auditoria
  WHERE creado_en <= now() - (interval '2 years' - interval '1 hour')
    AND accion NOT IN ('cobro_automatico.activar', 'cobro_automatico.monto');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;
REVOKE ALL ON FUNCTION purgar_auditoria_antigua() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purgar_auditoria_antigua() TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- El correo del pagador, a los 90 días de cancelado el cobro. El resto de la suscripción queda.
-- ---------------------------------------------------------------------------
CREATE FUNCTION purgar_correos_cobro() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.suscripciones_cobro SET correo_pagador = ''
  WHERE estado = 'cancelada'
    AND correo_pagador <> ''
    AND cancelada_en <= now() - (interval '90 days' - interval '1 hour');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;
REVOKE ALL ON FUNCTION purgar_correos_cobro() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purgar_correos_cobro() TO corexa_aplicacion;
