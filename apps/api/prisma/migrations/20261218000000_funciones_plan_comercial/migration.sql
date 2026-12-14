-- Funciones extra por plan comercial (diseño 2026-12-13, §12): el plan Básico no lleva ninguna
-- y el plan Pro incluye el cobro en línea. La lista vive en el plan y se revisa en el
-- servidor con funciones_del_gimnasio(); la base solo acepta funciones conocidas.
ALTER TABLE "planes_comerciales"
  ADD COLUMN "funciones" TEXT[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT "planes_comerciales_funciones_check"
    CHECK ("funciones" <@ ARRAY['cobro_en_linea']::text[]);

-- El superadmin las edita como el resto de las columnas del plan comercial.
GRANT UPDATE ("funciones") ON "planes_comerciales" TO corexa_aplicacion;

-- Las funciones del plan que tiene contratado el gimnasio fijado en el contexto, o vacío si no
-- tiene suscripción. Cada gimnasio solo ve lo suyo: la función lee la suscripción de
-- app_gimnasio_id() y nunca recibe un gimnasio como parámetro.
CREATE FUNCTION funciones_del_gimnasio()
RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(
    (SELECT p.funciones
       FROM public.suscripciones s
       JOIN public.planes_comerciales p ON p.id = s.plan_id
      WHERE s.gimnasio_id = public.app_gimnasio_id()),
    '{}'::text[]
  )
$$;
REVOKE ALL ON FUNCTION funciones_del_gimnasio() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION funciones_del_gimnasio() TO corexa_aplicacion;
