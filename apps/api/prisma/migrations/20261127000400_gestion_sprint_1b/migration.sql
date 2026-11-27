-- ===========================================================================
-- Sprint 1B: gestión de gimnasios (superadmin), usuarios, planes y socios.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Superadmin con contexto explícito. La API fija app.superadmin = 'si' solo en las
-- rutas de superadmin, para un usuario cuyo rol verificó en la base. Para operar sobre
-- un gimnasio, además fija ese gimnasio como contexto (app.gimnasio_id). Todas sus
-- acciones quedan auditadas. No es una excepción general: sin esa variable, el
-- superadmin no ve ni modifica nada de los gimnasios.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_es_superadmin() RETURNS boolean
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT coalesce(current_setting('app.superadmin', true), '') = 'si' $$;

DROP POLICY "gimnasios_aislamiento" ON "gimnasios";
-- Cada gimnasio ve su fila; el superadmin (con contexto explícito) ve todas.
CREATE POLICY "gimnasios_lectura" ON "gimnasios" FOR SELECT TO corexa_aplicacion
  USING ("id" = app_gimnasio_id() OR app_es_superadmin());
-- Solo el superadmin crea o modifica gimnasios, y solo el gimnasio fijado en el contexto.
CREATE POLICY "gimnasios_alta" ON "gimnasios" FOR INSERT TO corexa_aplicacion
  WITH CHECK (app_es_superadmin() AND "id" = app_gimnasio_id());
CREATE POLICY "gimnasios_cambios" ON "gimnasios" FOR UPDATE TO corexa_aplicacion
  USING (app_es_superadmin() AND "id" = app_gimnasio_id())
  WITH CHECK (app_es_superadmin() AND "id" = app_gimnasio_id());
GRANT INSERT ON "gimnasios" TO corexa_aplicacion;
GRANT UPDATE ("nombre", "telefono", "rut", "activo", "actualizado_en")
  ON "gimnasios" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Usuarios: el admin crea usuarios en su gimnasio y los desactiva. La política
-- existente exige que el gimnasio del usuario sea el del contexto, y el CHECK de la
-- tabla impide crear superadmins (exigen gimnasio nulo).
-- ---------------------------------------------------------------------------
GRANT INSERT ON "usuarios" TO corexa_aplicacion;
GRANT UPDATE ("email", "activo") ON "usuarios" TO corexa_aplicacion;

-- Revocar sesiones de otros usuarios del mismo gimnasio (al desactivar a alguien o al
-- desactivar el gimnasio). La política de sesiones solo deja tocar las propias, así que
-- estas funciones acotan la acción al gimnasio del contexto.
CREATE FUNCTION revocar_sesiones_de_usuario(p_usuario_id uuid, p_motivo motivo_revocacion)
RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH revocadas AS (
    UPDATE public.sesiones s
    SET revocada_en = now(), motivo_revocacion = p_motivo
    FROM public.usuarios u
    WHERE u.id = s.usuario_id
      AND u.id = p_usuario_id
      AND u.gimnasio_id = public.app_gimnasio_id()
      AND s.revocada_en IS NULL
    RETURNING s.id
  )
  SELECT count(*)::integer FROM revocadas
$$;

CREATE FUNCTION revocar_sesiones_del_gimnasio(p_motivo motivo_revocacion)
RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH revocadas AS (
    UPDATE public.sesiones s
    SET revocada_en = now(), motivo_revocacion = p_motivo
    FROM public.usuarios u
    WHERE u.id = s.usuario_id
      AND u.gimnasio_id = public.app_gimnasio_id()
      AND s.revocada_en IS NULL
    RETURNING s.id
  )
  SELECT count(*)::integer FROM revocadas
$$;

REVOKE ALL ON FUNCTION revocar_sesiones_de_usuario(uuid, motivo_revocacion) FROM PUBLIC;
REVOKE ALL ON FUNCTION revocar_sesiones_del_gimnasio(motivo_revocacion) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION revocar_sesiones_de_usuario(uuid, motivo_revocacion) TO corexa_aplicacion;
GRANT EXECUTE ON FUNCTION revocar_sesiones_del_gimnasio(motivo_revocacion) TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Estado de cobranza (CLAUDE.md, sección 9), calculado y nunca guardado.
-- security_invoker: la vista se evalúa con los permisos de quien consulta, así que el
-- RLS de socios, membresías y gimnasios se aplica igual. Debe dar el mismo resultado
-- que calcularEstadoCobranza de packages/shared (lo comprueba un test).
-- ---------------------------------------------------------------------------
CREATE VIEW "v_estado_socios" WITH (security_invoker = true) AS
WITH base AS (
  SELECT s.id AS socio_id,
         s.gimnasio_id,
         s.activo AS socio_activo,
         m.id AS membresia_id,
         m.plan_id,
         m.inicio,
         m.vencimiento,
         m.estado AS estado_membresia,
         g.dias_aviso,
         g.dias_gracia,
         (m.vencimiento - (now() AT TIME ZONE 'America/Santiago')::date) AS dias_para_vencer
  FROM socios s
  JOIN gimnasios g ON g.id = s.gimnasio_id
  LEFT JOIN membresias m ON m.socio_id = s.id AND m.estado <> 'terminada'
)
SELECT socio_id, gimnasio_id, socio_activo, membresia_id, plan_id, inicio, vencimiento,
       estado_membresia, dias_para_vencer,
       CASE
         WHEN membresia_id IS NULL THEN NULL
         WHEN estado_membresia = 'congelada' THEN 'congelado'
         WHEN dias_para_vencer > dias_aviso THEN 'al_dia'
         WHEN dias_para_vencer >= 0 THEN 'por_vencer'
         WHEN -dias_para_vencer <= dias_gracia THEN 'vencido'
         ELSE 'moroso'
       END AS estado_cobranza
FROM base;

GRANT SELECT ON "v_estado_socios" TO corexa_aplicacion;

-- Búsqueda de socios por apellido dentro de cada gimnasio.
CREATE INDEX "socios_gimnasio_apellido_idx" ON "socios" ("gimnasio_id", lower("apellido"), lower("nombre"));
