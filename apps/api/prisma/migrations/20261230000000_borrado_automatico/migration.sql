-- ===========================================================================
-- Borrado automático de datos antiguos (diseño 2026-12-27): sesiones e IP, bitácora, correo del
-- cobro automático y cuentas de los gimnasios que dejaron COREXA. Los plazos van escritos aquí y
-- no son parámetros: ningún error de la aplicación puede pedir "borra lo de ayer", y la aplicación
-- sigue sin permiso para borrar. Las ejecutan la tarea programada y el servidor, sin contexto de
-- gimnasio. Cada plazo vence una hora antes: el servidor purga cada hora y así no se pasa nunca.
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

-- ---------------------------------------------------------------------------
-- Cuentas del panel. Las dos primeras funciones son internas: la aplicación no las puede llamar
-- y las usa quien tiene el mismo dueño. La primera quita el correo de una cuenta de la bitácora.
-- El del administrador queda anotado también en los datos de su gimnasio.
-- ---------------------------------------------------------------------------
CREATE FUNCTION _quitar_correo_de_auditoria(p_usuario uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.auditoria SET datos = datos - 'email'
  WHERE entidad = 'usuario' AND entidad_id = p_usuario AND datos ? 'email';

  -- Solo si es o fue administradora: si no, el correo anotado ahí es de otra persona.
  UPDATE public.auditoria a SET datos = a.datos - 'admin' - 'adminEmail'
  FROM public.usuarios u
  WHERE u.id = p_usuario
    AND (u.rol = 'admin' OR EXISTS (
      SELECT 1 FROM public.auditoria r
      WHERE r.entidad = 'usuario' AND r.entidad_id = p_usuario
        AND r.accion = 'usuario.cambiar_rol' AND r.datos #>> '{rol,antes}' = 'admin'))
    AND a.gimnasio_id = u.gimnasio_id
    AND a.accion IN ('gimnasio.crear', 'gimnasio.editar');
END
$$;
REVOKE ALL ON FUNCTION _quitar_correo_de_auditoria(uuid) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Una cuenta. Si ninguna llave foránea la nombra se borra; si no, queda solo el nombre, sin
-- correo ni clave y desactivada. Lo decide la base al intentar borrarla. La bitácora no cuenta:
-- no tiene llave hacia usuarios.
-- ---------------------------------------------------------------------------
CREATE FUNCTION _eliminar_datos_cuenta(p_usuario uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_rol public.rol_usuario;
  v_soporte uuid;
BEGIN
  -- Bloquea la fila: nadie puede usar o editar la cuenta mientras se borra.
  SELECT rol, soporte_de INTO v_rol, v_soporte
    FROM public.usuarios WHERE id = p_usuario FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'la cuenta no existe' USING ERRCODE = 'no_data_found';
  END IF;
  IF v_rol = 'superadmin' OR v_soporte IS NOT NULL THEN
    RAISE EXCEPTION 'no se borra a un superadmin ni a soporte'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  PERFORM public._quitar_correo_de_auditoria(p_usuario);
  DELETE FROM public.sesiones WHERE usuario_id = p_usuario;
  DELETE FROM public.tokens_recuperacion WHERE usuario_id = p_usuario;
  DELETE FROM public.suscripciones_push WHERE usuario_id = p_usuario;

  BEGIN
    DELETE FROM public.usuarios WHERE id = p_usuario;
    RETURN 'borrada';
  EXCEPTION WHEN restrict_violation OR foreign_key_violation THEN
    -- '.invalid' no existe, así que nunca le llega un correo a nadie; '!' no es un hash.
    UPDATE public.usuarios
    SET email = id::text || '@eliminado.invalid', password_hash = '!', activo = false,
        ultimo_login = NULL, bloqueado_hasta = NULL, intentos_fallidos = 0,
        actualizado_en = now()
    WHERE id = p_usuario;
    RETURN 'solo_nombre';
  END;
END
$$;
REVOKE ALL ON FUNCTION _eliminar_datos_cuenta(uuid) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Las cuentas de los gimnasios cancelados hace 2 años. La suscripción queda bloqueada para que
-- una reactivación simultánea espere; la cuenta, para que dos pasadas a la vez no la repitan.
-- ---------------------------------------------------------------------------
CREATE FUNCTION purgar_cuentas_canceladas() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_cuenta record;
  v_n integer := 0;
BEGIN
  FOR v_cuenta IN
    SELECT u.id, u.gimnasio_id
    FROM public.suscripciones s
    JOIN public.usuarios u ON u.gimnasio_id = s.gimnasio_id
    WHERE s.cancelada_en <= now() - (interval '2 years' - interval '1 hour')
      AND u.soporte_de IS NULL
      AND u.email <> u.id::text || '@eliminado.invalid'
    ORDER BY u.id
    FOR SHARE OF s FOR UPDATE OF u
  LOOP
    PERFORM public._eliminar_datos_cuenta(v_cuenta.id);
    INSERT INTO public.auditoria (gimnasio_id, usuario_id, accion, entidad, entidad_id, datos)
    VALUES (v_cuenta.gimnasio_id, NULL, 'usuario.datos_eliminados', 'usuario', v_cuenta.id, '{}');
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;
REVOKE ALL ON FUNCTION purgar_cuentas_canceladas() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purgar_cuentas_canceladas() TO corexa_aplicacion;
