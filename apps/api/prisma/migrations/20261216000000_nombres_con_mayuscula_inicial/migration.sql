-- ===========================================================================
-- Mayúscula inicial en los nombres, apellidos y planes ya guardados. Diseño 2026-12-07.
--
-- Desde ahora la aplicación lo hace al guardar (`packages/shared/src/nombres.ts`); aquí se
-- repite la misma regla para corregir una sola vez lo anterior. Solo cambia mayúsculas y
-- espacios. La corre el dueño de las tablas, que no está sujeto a RLS.
-- ===========================================================================

CREATE OR REPLACE FUNCTION pg_temp.en_titulo(p_texto text, p_respetar_siglas boolean)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_palabra text;
  v_minuscula text;
  v_nueva text;
  v_letra text;
  v_posicion integer := 0;
  v_resultado text[] := '{}';
BEGIN
  FOREACH v_palabra IN ARRAY
    regexp_split_to_array(btrim(regexp_replace(translate(p_texto, U&'\00A0', ' '), '\s+', ' ', 'g')), ' ')
  LOOP
    v_posicion := v_posicion + 1;
    IF (v_palabra <> upper(v_palabra) AND v_palabra <> lower(v_palabra))
      OR (p_respetar_siglas AND v_palabra <> lower(v_palabra)) THEN
      v_resultado := v_resultado || v_palabra;
      CONTINUE;
    END IF;
    v_minuscula := lower(v_palabra);
    IF v_posicion > 1 AND v_minuscula IN ('de', 'del', 'la', 'las', 'los', 'y') THEN
      v_resultado := v_resultado || v_minuscula;
      CONTINUE;
    END IF;
    v_nueva := '';
    FOR i IN 1..length(v_minuscula) LOOP
      v_letra := substr(v_minuscula, i, 1);
      IF i = 1 OR strpos('-''’./(', substr(v_minuscula, i - 1, 1)) > 0 THEN
        v_letra := upper(v_letra);
      END IF;
      v_nueva := v_nueva || v_letra;
    END LOOP;
    v_resultado := v_resultado || v_nueva;
  END LOOP;
  RETURN array_to_string(v_resultado, ' ');
END;
$$;

WITH socios_nuevos AS (
  SELECT id,
         pg_temp.en_titulo(nombre, false) AS nombre,
         pg_temp.en_titulo(apellido, false) AS apellido
  FROM socios
  WHERE eliminado_en IS NULL
),
socios_cambiados AS (
  UPDATE socios s
  SET nombre = n.nombre, apellido = n.apellido, actualizado_en = now()
  FROM socios_nuevos n
  WHERE s.id = n.id AND (s.nombre <> n.nombre OR s.apellido <> n.apellido)
  RETURNING s.id, s.gimnasio_id
),
planes_nuevos AS (
  -- En un nombre con alguna minúscula, lo escrito en mayúsculas es una sigla.
  SELECT id, gimnasio_id, nombre AS actual,
         pg_temp.en_titulo(nombre, nombre <> upper(nombre)) AS nuevo
  FROM planes
),
planes_cambiados AS (
  -- Sin tocar `actualizado_en`: es la versión que comparan las solicitudes pendientes.
  UPDATE planes p
  SET nombre = n.nuevo
  FROM planes_nuevos n
  WHERE p.id = n.id
    AND n.nuevo <> n.actual
    -- El nombre es único por gimnasio: si chocaría con otro plan, se deja como está.
    AND NOT EXISTS (
      SELECT 1 FROM planes_nuevos o
      WHERE o.gimnasio_id = n.gimnasio_id
        AND o.id <> n.id
        AND (o.actual = n.nuevo OR o.nuevo = n.nuevo)
    )
  RETURNING p.id, p.gimnasio_id
),
cambiados AS (
  SELECT id, gimnasio_id, 'socio' AS tipo FROM socios_cambiados
  UNION ALL
  SELECT id, gimnasio_id, 'plan' FROM planes_cambiados
)
INSERT INTO auditoria (gimnasio_id, accion, entidad, entidad_id, datos)
SELECT gimnasio_id, 'datos.corregir_mayusculas', 'gimnasio', gimnasio_id,
       jsonb_build_object(
         'socios', coalesce(jsonb_agg(id) FILTER (WHERE tipo = 'socio'), '[]'::jsonb),
         'planes', coalesce(jsonb_agg(id) FILTER (WHERE tipo = 'plan'), '[]'::jsonb)
       )
FROM cambiados
GROUP BY gimnasio_id;

DROP FUNCTION pg_temp.en_titulo(text, boolean);
