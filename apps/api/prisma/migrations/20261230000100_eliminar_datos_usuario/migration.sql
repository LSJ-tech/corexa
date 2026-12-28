-- ===========================================================================
-- Eliminar a pedido los datos de una cuenta del panel (diseño 2026-12-27, §5). No modifica datos:
-- solo agrega una función y cambia cuatro, que conservan sus permisos.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- El botón "Eliminar sus datos" del superadmin, sobre una cuenta del gimnasio del contexto.
-- Primero se bloquea el gimnasio y después la cuenta, en el mismo orden que la purga.
-- ---------------------------------------------------------------------------
CREATE FUNCTION eliminar_datos_usuario(p_usuario uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_gimnasio uuid := public.app_gimnasio_id();
  v_abierto boolean;
  v_rol public.rol_usuario;
  v_soporte uuid;
  v_activa boolean;
  v_correo text;
BEGIN
  IF NOT public.app_es_superadmin() THEN
    RAISE EXCEPTION 'solo el superadmin puede eliminar los datos de una cuenta'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT activo INTO v_abierto FROM public.gimnasios WHERE id = v_gimnasio FOR SHARE;

  SELECT rol, soporte_de, activo, email INTO v_rol, v_soporte, v_activa, v_correo
    FROM public.usuarios
   WHERE id = p_usuario AND gimnasio_id = v_gimnasio
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'no_existe';
  END IF;
  IF v_rol = 'superadmin' OR v_soporte IS NOT NULL THEN
    RETURN 'no_permitida';
  END IF;
  IF v_correo = p_usuario::text || '@eliminado.invalid' THEN
    RETURN 'ya_eliminada';
  END IF;
  -- En un gimnasio cerrado nadie puede entrar a desactivarla.
  IF v_activa AND v_abierto THEN
    RETURN 'activa';
  END IF;
  RETURN public._eliminar_datos_cuenta(p_usuario);
END
$$;
REVOKE ALL ON FUNCTION eliminar_datos_usuario(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION eliminar_datos_usuario(uuid) TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Igual que antes, y ahora quita también el nombre del administrador junto a su correo.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION _quitar_correo_de_auditoria(p_usuario uuid) RETURNS void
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
  UPDATE public.auditoria SET datos = datos - 'admin' - 'adminEmail' - 'adminNombre'
  WHERE gimnasio_id = v_gimnasio
    AND accion IN ('gimnasio.crear', 'gimnasio.editar')
    AND ARRAY[datos ->> 'admin', datos #>> '{adminEmail,antes}', datos #>> '{adminEmail,despues}']
        && v_correos;
END
$$;

-- ---------------------------------------------------------------------------
-- Igual que antes, y ahora quita la IP de los registros sobre la cuenta. Una que se borra
-- entera tampoco deja su nombre.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION _eliminar_datos_cuenta(p_usuario uuid) RETURNS text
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
  -- La IP de los registros sobre ella misma.
  UPDATE public.auditoria SET datos = datos - 'ip'
  WHERE gimnasio_id = v_gimnasio
    AND ((entidad = 'usuario' AND entidad_id = p_usuario)
      OR (entidad = 'sesion' AND usuario_id = p_usuario));

  -- Sus ingresos fallidos, el reuso de su sesión y sus cambios de clave son sobre sí misma.
  IF NOT EXISTS (
    SELECT 1 FROM public.auditoria
    WHERE gimnasio_id = v_gimnasio AND usuario_id = p_usuario
      AND entidad <> 'sesion' AND entidad_id IS DISTINCT FROM p_usuario)
  THEN
    BEGIN
      DELETE FROM public.usuarios WHERE id = p_usuario;
      -- Tampoco queda su nombre en los registros sobre ella misma.
      UPDATE public.auditoria SET datos = datos - 'nombre'
      WHERE gimnasio_id = v_gimnasio
        AND ((entidad = 'usuario' AND entidad_id = p_usuario)
          OR (entidad = 'sesion' AND usuario_id = p_usuario));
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

-- ---------------------------------------------------------------------------
-- Eliminar un usuario sin actividad: ahora quita su correo de la bitácora y sus aparatos.
-- ---------------------------------------------------------------------------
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
    -- Antes de borrarla: se necesita la cuenta para saber qué correos fueron suyos.
    PERFORM public._quitar_correo_de_auditoria(p_usuario);
    DELETE FROM public.suscripciones_push WHERE usuario_id = p_usuario;
    DELETE FROM public.sesiones WHERE usuario_id = p_usuario;
    DELETE FROM public.tokens_recuperacion WHERE usuario_id = p_usuario;
    DELETE FROM public.usuarios WHERE id = p_usuario;
  EXCEPTION WHEN restrict_violation OR foreign_key_violation THEN
    -- Las llaves de este esquema son ON DELETE RESTRICT, que lanza restrict_violation
    -- (23001); foreign_key_violation (23503) cubre una llave NO ACTION futura.
    -- Al salir del bloque se deshace todo lo anterior, también la bitácora y las sesiones.
    RETURN 'con_actividad';
  END;
  RETURN 'eliminado';
END
$$;

-- ---------------------------------------------------------------------------
-- Igual que antes, y el administrador que cuenta para la puesta en marcha no es una cuenta
-- eliminada.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma_uso_gimnasios()
RETURNS TABLE (
  gimnasio_id uuid,
  socios_total integer,
  socios_activos integer,
  al_dia integer,
  por_vencer integer,
  vencidos integer,
  morosos integer,
  congelados integer,
  planes_activos integer,
  con_correo integer,
  pagos integer,
  ultimo_pago date,
  ultima_asistencia date,
  asistencias_30d integer,
  admin_ultimo_login timestamptz,
  admin_cambio_password boolean,
  dispositivos_activos integer,
  carteles_activos integer
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_hoy date := (now() AT TIME ZONE 'America/Santiago')::date;
BEGIN
  IF NOT public.app_es_superadmin() THEN
    RAISE EXCEPTION 'solo el superadmin puede ver el uso de los gimnasios'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
  SELECT g.id,
         coalesce(e.total, 0),
         coalesce(e.activos, 0),
         coalesce(e.al_dia, 0),
         coalesce(e.por_vencer, 0),
         coalesce(e.vencidos, 0),
         coalesce(e.morosos, 0),
         coalesce(e.congelados, 0),
         (SELECT count(*)::integer FROM public.planes p WHERE p.gimnasio_id = g.id AND p.activo),
         (SELECT count(*)::integer FROM public.socios s
            WHERE s.gimnasio_id = g.id AND s.activo AND s.acepta_correo AND s.email IS NOT NULL),
         (SELECT count(*)::integer FROM public.pagos pa
            WHERE pa.gimnasio_id = g.id AND NOT pa.anulado),
         (SELECT max(pa.fecha_pago) FROM public.pagos pa
            WHERE pa.gimnasio_id = g.id AND NOT pa.anulado),
         (SELECT max(a.fecha) FROM public.asistencias a
            WHERE a.gimnasio_id = g.id AND a.anulada_en IS NULL),
         (SELECT count(*)::integer FROM public.asistencias a
            WHERE a.gimnasio_id = g.id AND a.anulada_en IS NULL AND a.fecha > v_hoy - 30),
         ad.ultimo_login,
         coalesce(ad.cambio_password, false),
         (SELECT count(*)::integer FROM public.dispositivos_asistencia d
            WHERE d.gimnasio_id = g.id AND d.revocado_en IS NULL),
         (SELECT count(*)::integer FROM public.carteles_asistencia c
            WHERE c.gimnasio_id = g.id AND c.desactivado_en IS NULL)
  FROM public.gimnasios g
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS total,
           count(*) FILTER (WHERE v.socio_activo)::integer AS activos,
           count(*) FILTER (WHERE v.socio_activo AND v.estado_cobranza = 'al_dia')::integer AS al_dia,
           count(*) FILTER (WHERE v.socio_activo AND v.estado_cobranza = 'por_vencer')::integer AS por_vencer,
           count(*) FILTER (WHERE v.socio_activo AND v.estado_cobranza = 'vencido')::integer AS vencidos,
           count(*) FILTER (WHERE v.socio_activo AND v.estado_cobranza = 'moroso')::integer AS morosos,
           count(*) FILTER (WHERE v.socio_activo AND v.estado_cobranza = 'congelado')::integer AS congelados
    FROM public.v_estado_socios v
    WHERE v.gimnasio_id = g.id
  ) e ON true
  LEFT JOIN LATERAL (
    SELECT u.ultimo_login, NOT u.debe_cambiar_password AS cambio_password
    FROM public.usuarios u
    WHERE u.gimnasio_id = g.id AND u.rol = 'admin' AND u.soporte_de IS NULL
      AND u.email <> u.id::text || '@eliminado.invalid'
    ORDER BY u.id
    LIMIT 1
  ) ad ON true;
END
$$;
