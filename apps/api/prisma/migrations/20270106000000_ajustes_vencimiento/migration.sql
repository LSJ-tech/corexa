-- ===========================================================================
-- Congelar a un moroso y cambiar el vencimiento (diseño 2026-12-30): el registro de cada
-- vencimiento movido sin un pago y los dos tipos nuevos de solicitud.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Solo se agrega y se lee: es lo que el dueño revisa de todo lo que se dejó de cobrar.
-- ---------------------------------------------------------------------------
CREATE TABLE "ajustes_vencimiento" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "gimnasio_id" UUID NOT NULL,
  "membresia_id" UUID NOT NULL,
  "tipo" VARCHAR(20) NOT NULL,
  "vencimiento_anterior" DATE NOT NULL,
  "vencimiento_nuevo" DATE NOT NULL,
  "desde" DATE,
  "hasta" DATE,
  "ingresos" INTEGER NOT NULL,
  "motivo" VARCHAR(120) NOT NULL,
  "solicitado_por" UUID,
  "registrado_por" UUID NOT NULL,
  "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ajustes_vencimiento_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ajustes_vencimiento_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id")
    REFERENCES "gimnasios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "ajustes_vencimiento_gimnasio_id_membresia_id_fkey"
    FOREIGN KEY ("gimnasio_id", "membresia_id")
    REFERENCES "membresias" ("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "ajustes_vencimiento_solicitado_por_fkey" FOREIGN KEY ("solicitado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "ajustes_vencimiento_registrado_por_fkey" FOREIGN KEY ("registrado_por")
    REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "ajustes_vencimiento_tipo_check"
    CHECK ("tipo" IN ('meses_no_cobrados', 'reactivacion', 'correccion')),
  CONSTRAINT "ajustes_vencimiento_vencimiento_check"
    CHECK ("vencimiento_nuevo" <> "vencimiento_anterior"),
  CONSTRAINT "ajustes_vencimiento_tramo_check" CHECK (("desde" IS NULL) = ("hasta" IS NULL)),
  CONSTRAINT "ajustes_vencimiento_ingresos_check" CHECK ("ingresos" >= 0)
);
-- La historia de una ficha, y el informe del mes del gimnasio.
CREATE INDEX "ajustes_vencimiento_gimnasio_id_membresia_id_creado_en_idx"
  ON "ajustes_vencimiento" ("gimnasio_id", "membresia_id", "creado_en" DESC);
CREATE INDEX "ajustes_vencimiento_gimnasio_id_creado_en_idx"
  ON "ajustes_vencimiento" ("gimnasio_id", "creado_en" DESC);

ALTER TABLE "ajustes_vencimiento" ENABLE ROW LEVEL SECURITY;
-- Quien lo pidió y quien lo registró tienen que ser del gimnasio: la llave foránea sola no lo
-- comprueba.
CREATE POLICY "ajustes_vencimiento_aislamiento" ON "ajustes_vencimiento"
  TO corexa_aplicacion
  USING ("gimnasio_id" = app_gimnasio_id())
  WITH CHECK (
    "gimnasio_id" = app_gimnasio_id()
    AND EXISTS (
      SELECT 1 FROM "usuarios" u
      WHERE u."id" = "ajustes_vencimiento"."registrado_por"
        AND u."gimnasio_id" = "ajustes_vencimiento"."gimnasio_id"
    )
    AND (
      "solicitado_por" IS NULL
      OR EXISTS (
        SELECT 1 FROM "usuarios" u
        WHERE u."id" = "ajustes_vencimiento"."solicitado_por"
          AND u."gimnasio_id" = "ajustes_vencimiento"."gimnasio_id"
      )
    )
  );
GRANT SELECT, INSERT ON "ajustes_vencimiento" TO corexa_aplicacion;

-- ---------------------------------------------------------------------------
-- Los dos pedidos nuevos a un administrador. "datos" ya es obligatorio para ellos: el check de
-- la columna solo exime a los dos tipos de la primera etapa.
-- ---------------------------------------------------------------------------
ALTER TABLE "solicitudes_aprobacion" DROP CONSTRAINT "solicitudes_aprobacion_tipo_check";
ALTER TABLE "solicitudes_aprobacion" ADD CONSTRAINT "solicitudes_aprobacion_tipo_check"
  CHECK ("tipo" IN ('anular_pago', 'autorizar_ingreso', 'crear_plan', 'editar_plan',
                    'precio_especial', 'congelar', 'reactivar', 'congelar_con_deuda',
                    'cambiar_vencimiento'));

-- ---------------------------------------------------------------------------
-- Eliminar los datos de un socio: es la función vigente (20261229000000); ahora sus cambios de
-- vencimiento cuentan como historial y se redacta su motivo. CREATE OR REPLACE conserva sus
-- permisos.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION eliminar_datos_socio(p_socio uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_g uuid := public.app_gimnasio_id();
  v_s public.socios%ROWTYPE;
  v_mem uuid[];
  v_mem_vigentes uuid[];
  v_pag uuid[];
  v_asi uuid[];
  v_rec uuid[];
  v_aud_socio uuid[];
  v_aud_otras uuid[];
  v_sol uuid[];
  v_cob uuid[];
  v_sus uuid[];
  v_aju uuid[];
  v_tiene_historial boolean;
  v_red jsonb := '[]'::jsonb;
  v_tmp jsonb;
  v_membresias jsonb := '[]'::jsonb;
  v_recordatorios jsonb := '[]'::jsonb;
BEGIN
  IF v_g IS NULL THEN
    RAISE EXCEPTION 'se necesita el contexto de un gimnasio' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Bloquea al socio: dos eliminaciones simultáneas se turnan y la segunda ve el resultado.
  SELECT * INTO v_s FROM public.socios WHERE id = p_socio AND gimnasio_id = v_g FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'no_existe';
  END IF;
  IF v_s.eliminado_en IS NOT NULL THEN
    RETURN 'ya_eliminado';
  END IF;

  -- Las solicitudes pendientes del socio se bloquean antes que el resto, en el mismo orden que
  -- usa quien las aprueba (primero la solicitud, después el socio o su membresía): así no se
  -- traban una a la otra.
  PERFORM 1 FROM public.solicitudes_aprobacion
   WHERE gimnasio_id = v_g AND socio_id = p_socio AND estado = 'pendiente' FOR UPDATE;

  -- Se turna con un pago o un ingreso que se esté registrando: sin esto, su texto libre
  -- (referencia, motivo) podría confirmarse después de leerlo aquí y quedar sin redactar.
  -- Es el mismo bloqueo que toma el registro de ingresos (asistencia/servicio.ts) y el de
  -- pedir una solicitud (solicitudes/servicio.ts).
  PERFORM pg_advisory_xact_lock(hashtextextended(p_socio::text, 0));

  -- Lo que estaba pendiente deja de poder aprobarse: sin los datos del socio, ya no hay nada
  -- que anular ni a quién autorizar, y quien la resolviera podría escribir su nombre en un
  -- motivo de rechazo que nadie redactaría. Queda cerrada como vencida.
  UPDATE public.solicitudes_aprobacion
     SET estado = 'vencida', resuelta_en = now()
   WHERE gimnasio_id = v_g AND socio_id = p_socio AND estado = 'pendiente';
  PERFORM 1 FROM public.membresias WHERE socio_id = p_socio FOR UPDATE;

  v_mem := ARRAY(SELECT id FROM public.membresias WHERE socio_id = p_socio);
  v_mem_vigentes := ARRAY(
    SELECT id FROM public.membresias WHERE socio_id = p_socio AND estado <> 'terminada');
  v_pag := ARRAY(SELECT id FROM public.pagos WHERE membresia_id = ANY(v_mem));
  v_asi := ARRAY(SELECT id FROM public.asistencias WHERE socio_id = p_socio);
  v_rec := ARRAY(SELECT id FROM public.recordatorios WHERE membresia_id = ANY(v_mem));
  v_cob := ARRAY(SELECT id FROM public.cobros_en_linea WHERE membresia_id = ANY(v_mem));
  v_sus := ARRAY(SELECT id FROM public.suscripciones_cobro WHERE membresia_id = ANY(v_mem));
  v_aju := ARRAY(SELECT id FROM public.ajustes_vencimiento WHERE membresia_id = ANY(v_mem));
  -- Un socio con enlace de pago que ya abrió un cobro, o que tiene una suscripción de cobro
  -- automático, también cuenta como con historial: cobro y suscripción apuntan a su membresía y a
  -- su enlace, y esas filas no se borran. Tampoco los cambios de vencimiento: son el registro
  -- de lo que se dejó de cobrar.
  v_tiene_historial := cardinality(v_pag) > 0 OR cardinality(v_asi) > 0
    OR cardinality(v_cob) > 0 OR cardinality(v_sus) > 0 OR cardinality(v_aju) > 0;

  -- Auditoría: la del propio socio se vacía; la de sus membresías, pagos e ingresos solo si
  -- trae texto libre (motivo o referencia). La fila no se borra: queda quién hizo qué y cuándo.
  v_aud_socio := ARRAY(
    SELECT id FROM public.auditoria
    WHERE gimnasio_id = v_g AND entidad = 'socio' AND entidad_id = p_socio);
  v_aud_otras := ARRAY(
    SELECT id FROM public.auditoria
    WHERE gimnasio_id = v_g
      AND NOT (entidad = 'socio' AND entidad_id = p_socio)
      AND (datos ->> 'socioId' = p_socio::text OR entidad_id = ANY(v_mem || v_pag || v_asi))
      AND (datos::text LIKE '%motivo%' OR datos::text LIKE '%referencia%'));
  v_red := v_red
    || public._socio_redactar('auditoria', 'datos', '''{"redactado": true}''::jsonb', v_aud_socio)
    || public._socio_redactar('auditoria', 'datos', '''{"redactado": true}''::jsonb', v_aud_otras);

  -- El RUT también puede estar en el detalle de errores de una importación.
  WITH v AS (
    SELECT id, detalle_errores AS viejo FROM public.importaciones
    WHERE gimnasio_id = v_g AND detalle_errores::text LIKE '%' || v_s.rut || '%'
  ), c AS (
    UPDATE public.importaciones t
    SET detalle_errores = replace(v.viejo::text, v_s.rut, 'ELIMINADO')::jsonb
    FROM v WHERE t.id = v.id RETURNING v.id, v.viejo
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           't', 'importaciones', 'id', c.id, 'c', 'detalle_errores', 'v', c.viejo)), '[]'::jsonb)
  INTO v_tmp FROM c;
  v_red := v_red || v_tmp;

  -- Las solicitudes de aprobación del socio traen texto libre (el motivo de quien pidió y el de
  -- quien rechazó, que pudieron nombrar a alguien). Se vacían en los dos casos, también al borrar
  -- del todo: las filas se conservan, sin llave hacia el socio. La restauración las devuelve.
  v_sol := ARRAY(
    SELECT id FROM public.solicitudes_aprobacion WHERE gimnasio_id = v_g AND socio_id = p_socio);
  v_red := v_red
    || public._socio_redactar('solicitudes_aprobacion', 'motivo', '''(eliminado)''', v_sol)
    || public._socio_redactar('solicitudes_aprobacion', 'motivo_rechazo', '''(eliminado)''', v_sol);

  -- Los contactos de rescate se borran en los dos casos y no cuentan como historial. No van a la
  -- papelera: restaurar al socio no los recupera.
  DELETE FROM public.contactos_rescate WHERE gimnasio_id = v_g AND socio_id = p_socio;

  -- Lo que envió y nadie ha revisado, por su RUT o por su teléfono y nombre (el apellido se
  -- compara solo si la ficha lo tiene). Sin teléfono en la ficha, solo por RUT. Se borra en los
  -- dos casos, no cuenta como historial y no va a la papelera. v_s: los datos de antes.
  DELETE FROM public.envios_datos
   WHERE gimnasio_id = v_g
     AND (rut = v_s.rut
       OR (telefono = v_s.telefono
         AND public._nombre_comparable(nombre) = public._nombre_comparable(v_s.nombre)
         AND (v_s.apellido = ''
           OR public._nombre_comparable(apellido) = public._nombre_comparable(v_s.apellido))));

  IF v_tiene_historial THEN
    -- Su membresía termina: así no se le puede registrar un pago, congelar ni cambiar el plan,
    -- y deja de contar en lo que se espera cobrar. La restauración la devuelve a como estaba.
    -- Textos libres de los registros que se conservan.
    v_red := v_red
      || public._socio_redactar('membresias', 'estado', '''terminada''::public.estado_membresia', v_mem_vigentes)
      || public._socio_redactar('pagos', 'referencia', '''(eliminado)''', v_pag)
      || public._socio_redactar('pagos', 'motivo_anulacion', '''(eliminado)''', v_pag)
      || public._socio_redactar('membresias', 'motivo_precio_especial', '''(eliminado)''', v_mem)
      || public._socio_redactar('membresias', 'motivo_congelamiento', '''(eliminado)''', v_mem)
      || public._socio_redactar('asistencias', 'motivo_anulacion', '''(eliminado)''', v_asi)
      || public._socio_redactar('ajustes_vencimiento', 'motivo', '''(eliminado)''', v_aju)
      || public._socio_redactar('recordatorios', 'error', 'NULL', v_rec)
      -- El id de Meta lleva el teléfono codificado.
      || public._socio_redactar('recordatorios', 'proveedor_mensaje_id', 'NULL', v_rec)
      -- La nota de quien resolvió un cobro en línea. El motivo es un texto fijo y se conserva.
      || public._socio_redactar('cobros_en_linea', 'nota', '''(eliminado)''', v_cob)
      -- El correo del pagador de sus suscripciones de cobro automático (vacío, no nulo).
      || public._socio_redactar('suscripciones_cobro', 'correo_pagador', '''''', v_sus);

    -- Sus suscripciones se cancelan y quedan marcadas como desalineadas: la tarea de
    -- sincronización las cancela en Mercado Pago (aquí no se llama a nadie fuera de la base). Una
    -- que ya estaba cancelada conserva su marca, que puede o no estar pendiente de sincronizar.
    UPDATE public.suscripciones_cobro
    SET estado = 'cancelada', desalineada = true, motivo_cancelacion = 'socio_eliminado',
        cancelada_en = now(), actualizado_en = now()
    WHERE id = ANY(v_sus) AND estado <> 'cancelada';

    -- Ningún aviso pendiente sale después de la eliminación.
    UPDATE public.recordatorios
    SET estado = 'omitido', motivo_omision = 'socio eliminado', actualizado_en = now()
    WHERE id = ANY(v_rec) AND estado IN ('pendiente', 'fallido');

    UPDATE public.socios
    SET rut = public._socio_rut_de_reemplazo(),
        rut_pendiente = false,
        nombre = 'Socio',
        apellido = 'eliminado',
        telefono = '+56900000000',
        email = NULL,
        fecha_nacimiento = NULL,
        fecha_ingreso = NULL,
        sexo = NULL,
        acepta_whatsapp = false,
        acepta_whatsapp_en = NULL,
        acepta_correo = false,
        acepta_correo_en = NULL,
        activo = false,
        eliminado_en = now(),
        codigo_acceso = public.generar_codigo_acceso(),
        codigo_acceso_creado_en = now(),
        codigo_acceso_enviado_en = NULL,
        actualizado_en = now()
    WHERE id = p_socio;
  ELSE
    SELECT coalesce(jsonb_agg(to_jsonb(m)), '[]'::jsonb) INTO v_membresias
    FROM public.membresias m WHERE m.socio_id = p_socio;
    SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) INTO v_recordatorios
    FROM public.recordatorios r WHERE r.id = ANY(v_rec);

    DELETE FROM public.recordatorios WHERE id = ANY(v_rec);
    -- Sin cobros, sus enlaces de pago no tienen nada que respaldar y se borran con el socio.
    DELETE FROM public.enlaces_pago WHERE socio_id = p_socio;
    DELETE FROM public.membresias WHERE socio_id = p_socio;
    DELETE FROM public.socios WHERE id = p_socio;
  END IF;

  INSERT INTO public.socios_papelera
    (gimnasio_id, socio_id, tipo, socio, membresias, recordatorios, redactados, purgar_en)
  VALUES
    (v_g, p_socio, CASE WHEN v_tiene_historial THEN 'anonimizado' ELSE 'borrado' END,
     to_jsonb(v_s), v_membresias, v_recordatorios, v_red, now() + interval '7 days' - interval '1 hour');

  RETURN CASE WHEN v_tiene_historial THEN 'anonimizado' ELSE 'borrado' END;
END
$$;
