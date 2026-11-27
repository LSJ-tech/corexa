-- El rol de la aplicación necesita USAGE sobre el esquema public para ver las tablas.
-- En una base recién creada lo recibe a través de PUBLIC, pero si el esquema se vuelve
-- a crear (por ejemplo, con `prisma migrate reset`) ese permiso no existe. Se concede
-- de forma explícita para no depender de cómo se creó el esquema.
GRANT USAGE ON SCHEMA public TO corexa_aplicacion;
