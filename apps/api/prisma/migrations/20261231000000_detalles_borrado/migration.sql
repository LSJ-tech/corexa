-- ===========================================================================
-- Detalles del borrado automático (diseño 2026-12-28). No modifica datos: agrega dos funciones y
-- cambia cinco, que conservan sus permisos.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- El correo del pagador, también el de una inscripción que nunca se terminó: en un gimnasio
-- cerrado nadie la expira.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION purgar_correos_cobro() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.suscripciones_cobro SET correo_pagador = ''
  WHERE correo_pagador <> ''
    AND ((estado = 'cancelada' AND cancelada_en <= now() - (interval '90 days' - interval '1 hour'))
      OR (estado = 'pendiente' AND creado_en <= now() - (interval '90 days' - interval '1 hour')));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;

-- ---------------------------------------------------------------------------
-- Quita los datos de una cuenta de los registros sobre su gimnasio. Los nuevos dicen de qué
-- cuenta son; en los anteriores solo queda el correo.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION _quitar_correo_de_auditoria(p_usuario uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_gimnasio uuid;
  v_desde timestamptz;
  v_correos text[];
BEGIN
  -- Antes de que existiera la cuenta, ese correo era de otra persona.
  SELECT gimnasio_id, creado_en - interval '1 minute' INTO v_gimnasio, v_desde
    FROM public.usuarios WHERE id = p_usuario;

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
      AND NOT a.datos ? 'adminId' AND a.creado_en >= v_desde
  )
  SELECT array_agg(correo) INTO v_correos FROM propios;

  UPDATE public.auditoria SET datos = datos - 'email'
  WHERE entidad = 'usuario' AND entidad_id = p_usuario AND datos ? 'email';

  -- En los datos del gimnasio puede estar anotado otro administrador: solo se quitan los suyos.
  -- Los registros que dicen de qué cuenta son se limpian por ella y nunca por correo.
  UPDATE public.auditoria SET datos = datos - 'adminNombre'
  WHERE gimnasio_id = v_gimnasio
    AND accion IN ('gimnasio.crear', 'gimnasio.editar')
    AND datos ->> 'adminId' = p_usuario::text;

  UPDATE public.auditoria SET datos = datos - 'admin' - 'adminEmail' - 'adminNombre'
  WHERE gimnasio_id = v_gimnasio
    AND accion IN ('gimnasio.crear', 'gimnasio.editar')
    AND NOT datos ? 'adminId' AND creado_en >= v_desde
    AND ARRAY[datos ->> 'admin', datos #>> '{adminEmail,antes}', datos #>> '{adminEmail,despues}']
        && v_correos;
END
$$;

-- ---------------------------------------------------------------------------
-- Al cambiar el correo del administrador se quitan de la bitácora el nombre y el correo que
-- tenía. Se llama antes de actualizar la cuenta, sobre una del gimnasio del contexto.
-- ---------------------------------------------------------------------------
CREATE FUNCTION olvidar_administrador_anterior(p_usuario uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_gimnasio uuid := public.app_gimnasio_id();
BEGIN
  IF NOT public.app_es_superadmin() THEN
    RAISE EXCEPTION 'solo el superadmin puede cambiar al administrador'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.usuarios WHERE id = p_usuario AND gimnasio_id = v_gimnasio)
  THEN
    RAISE EXCEPTION 'la cuenta no existe' USING ERRCODE = 'no_data_found';
  END IF;

  PERFORM public._quitar_correo_de_auditoria(p_usuario);
  UPDATE public.auditoria SET datos = datos - 'nombre'
  WHERE gimnasio_id = v_gimnasio AND entidad = 'usuario' AND entidad_id = p_usuario
    AND datos ? 'nombre';
END
$$;
REVOKE ALL ON FUNCTION olvidar_administrador_anterior(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION olvidar_administrador_anterior(uuid) TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Una cuenta que se borra entera se lleva los avisos de COREXA que recibió. Si no se puede
-- borrar, el bloque se deshace y los avisos quedan.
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
      DELETE FROM public.avisos_corexa WHERE usuario_id = p_usuario;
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

-- Eliminar un usuario sin actividad: también se van los avisos de COREXA que recibió.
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
    DELETE FROM public.avisos_corexa WHERE usuario_id = p_usuario;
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
-- La purga de las cuentas: si una falla, las demás se borran igual y se informa cuántas fallaron
-- y el código del primer error, nunca de quién.
-- ---------------------------------------------------------------------------
CREATE FUNCTION purgar_cuentas_vencidas(
  OUT eliminadas integer, OUT fallidas integer, OUT codigo text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_cuenta record;
BEGIN
  eliminadas := 0;
  fallidas := 0;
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
    BEGIN
      PERFORM public._eliminar_datos_cuenta(v_cuenta.id);
      INSERT INTO public.auditoria (gimnasio_id, usuario_id, accion, entidad, entidad_id, datos)
      VALUES (v_cuenta.gimnasio_id, NULL, 'usuario.datos_eliminados', 'usuario', v_cuenta.id, '{}');
      eliminadas := eliminadas + 1;
    EXCEPTION
      -- Un bloqueo mutuo deshace la pasada entera: la API la repite.
      WHEN deadlock_detected THEN RAISE;
      -- Solo el código: el mensaje puede traer datos.
      WHEN OTHERS THEN
        fallidas := fallidas + 1;
        codigo := coalesce(codigo, SQLSTATE);
    END;
  END LOOP;
END
$$;
REVOKE ALL ON FUNCTION purgar_cuentas_vencidas() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purgar_cuentas_vencidas() TO corexa_aplicacion;

-- La versión anterior de la API la llama mientras se publica esta.
CREATE OR REPLACE FUNCTION purgar_cuentas_canceladas() RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT eliminadas FROM public.purgar_cuentas_vencidas();
$$;
