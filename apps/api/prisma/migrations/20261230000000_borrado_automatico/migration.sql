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
-- y las usa quien tiene el mismo dueño. La primera quita los correos de una cuenta de la
-- bitácora. Los de un administrador quedan anotados también en los datos de su gimnasio.
-- ---------------------------------------------------------------------------
CREATE FUNCTION _quitar_correo_de_auditoria(p_usuario uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_gimnasio uuid;
  v_correos text[];
BEGIN
  SELECT gimnasio_id INTO v_gimnasio FROM public.usuarios WHERE id = p_usuario;

  -- Todos los correos que tuvo la cuenta, reunidos antes de limpiar nada: el actual, los de sus
  -- propios registros y, hacia atrás, los que se le corrigieron desde los datos del gimnasio.
  WITH RECURSIVE propios(correo) AS (
    (
      SELECT email::text FROM public.usuarios WHERE id = p_usuario
      UNION
      SELECT v.correo
      FROM public.auditoria a
      CROSS JOIN LATERAL (VALUES
        (CASE WHEN jsonb_typeof(a.datos -> 'email') = 'string' THEN a.datos ->> 'email' END),
        (a.datos #>> '{email,antes}'),
        (a.datos #>> '{email,despues}')) AS v(correo)
      WHERE a.entidad = 'usuario' AND a.entidad_id = p_usuario AND v.correo IS NOT NULL
    )
    UNION
    SELECT a.datos #>> '{adminEmail,antes}'
    FROM propios p
    JOIN public.auditoria a ON a.datos #>> '{adminEmail,despues}' = p.correo
    WHERE a.gimnasio_id = v_gimnasio AND a.accion = 'gimnasio.editar'
  )
  SELECT array_agg(correo) INTO v_correos FROM propios;

  UPDATE public.auditoria SET datos = datos - 'email'
  WHERE entidad = 'usuario' AND entidad_id = p_usuario AND datos ? 'email';

  -- En los datos del gimnasio puede estar anotado otro administrador: solo se quitan los suyos.
  UPDATE public.auditoria SET datos = datos - 'admin' - 'adminEmail'
  WHERE gimnasio_id = v_gimnasio
    AND accion IN ('gimnasio.crear', 'gimnasio.editar')
    AND ARRAY[datos ->> 'admin', datos #>> '{adminEmail,antes}', datos #>> '{adminEmail,despues}']
        && v_correos;
END
$$;
REVOKE ALL ON FUNCTION _quitar_correo_de_auditoria(uuid) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Una cuenta. Si no hizo nada se borra; si hizo algo, queda solo el nombre, sin correo ni clave y
-- desactivada. Hizo algo si la bitácora la anota actuando sobre algo ajeno (no tiene llave hacia
-- usuarios, así que se mira aparte) o si una llave foránea impide borrarla.
-- ---------------------------------------------------------------------------
CREATE FUNCTION _eliminar_datos_cuenta(p_usuario uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_gimnasio uuid;
  v_rol public.rol_usuario;
  v_soporte uuid;
BEGIN
  -- Bloquea la fila: nadie puede usar o editar la cuenta mientras se borra.
  SELECT gimnasio_id, rol, soporte_de INTO v_gimnasio, v_rol, v_soporte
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

  -- Sus ingresos fallidos, el reuso de su sesión y sus cambios de clave son sobre sí misma.
  IF NOT EXISTS (
    SELECT 1 FROM public.auditoria
    WHERE gimnasio_id = v_gimnasio AND usuario_id = p_usuario
      AND entidad <> 'sesion' AND entidad_id IS DISTINCT FROM p_usuario)
  THEN
    BEGIN
      DELETE FROM public.usuarios WHERE id = p_usuario;
      RETURN 'borrada';
    EXCEPTION WHEN restrict_violation OR foreign_key_violation THEN
      NULL; -- Otra tabla la nombra: sigue abajo y queda solo el nombre.
    END;
  END IF;

  -- '.invalid' no existe, así que nunca le llega un correo a nadie; '!' no es un hash.
  UPDATE public.usuarios
  SET email = id::text || '@eliminado.invalid', password_hash = '!', activo = false,
      ultimo_login = NULL, bloqueado_hasta = NULL, intentos_fallidos = 0,
      actualizado_en = now()
  WHERE id = p_usuario;
  RETURN 'solo_nombre';
END
$$;
REVOKE ALL ON FUNCTION _eliminar_datos_cuenta(uuid) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Las cuentas de los gimnasios cancelados hace 2 años que siguen cerrados ("Abrir el acceso" no
-- anula la cancelación). Gimnasio y suscripción quedan bloqueados para que abrirlo o reactivarlo
-- a la vez espere; la cuenta, para que dos pasadas a la vez no la repitan.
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
    JOIN public.gimnasios g ON g.id = s.gimnasio_id
    JOIN public.usuarios u ON u.gimnasio_id = s.gimnasio_id
    WHERE s.cancelada_en <= now() - (interval '2 years' - interval '1 hour')
      AND NOT g.activo
      AND u.soporte_de IS NULL
      AND u.email <> u.id::text || '@eliminado.invalid'
    ORDER BY u.id
    FOR SHARE OF s, g FOR UPDATE OF u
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
