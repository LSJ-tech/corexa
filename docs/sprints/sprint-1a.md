# Sprint 1A

> Reglas generales en `CLAUDE.md`. Este sprint no tiene pantallas de negocio: deja la base segura sobre la que se construye todo lo demás.

## Objetivo

Un monorepo funcionando con PostgreSQL, migraciones, autenticación segura, roles y aislamiento por gimnasio con RLS demostrado por tests.

## Etapas

### 1. Monorepo e infraestructura
- Monorepo con pnpm workspaces y Turborepo.
- TypeScript estricto, ESLint y Prettier compartidos (`packages/config-*`).
- `apps/api` (Fastify), `apps/admin` (Next.js con solo una página de inicio y login vacío), `apps/socios` (esqueleto Expo), `packages/shared`.
- Scripts: `dev`, `test`, `lint`, `typecheck`, `build`.
- Docker Compose con PostgreSQL.
- `.env.example`, `.gitignore`, README inicial y `CLAUDE.md` (ya existe; solo actualizar "Estado del proyecto").
- GitHub Actions: lint, typecheck, tests con Postgres de servicio y build.

### 2. Base de datos
- Prisma con esquema de: gimnasios, usuarios, sesiones, tokens_recuperacion, planes, socios, membresias, auditoria (pagos, recordatorios, importaciones y ejecuciones_job se agregan en sus sprints).
- Migraciones versionadas, UUID, relaciones, índices, constraints (incluidas las que impiden referencias entre gimnasios y la de una membresía no terminada por socio).
- Roles de base de datos: uno para migraciones y otro para la aplicación, sujeto a RLS.
- Políticas RLS (`USING` y `WITH CHECK`) en todas las tablas tenant.
- Mecanismo de contexto por transacción (`set_config('app.gimnasio_id', ..., true)`) integrado con Prisma, documentado en el README.
- Verificar que la conexión de la aplicación no puede saltarse RLS.

### 3. Utilidades compartidas
- RUT, teléfono, moneda y fechas en `packages/shared`, con tests unitarios.

### 4. Seed
- Gimnasio Cosmos (datos ficticios) y un segundo gimnasio ficticio.
- Un admin y un staff por gimnasio, y un superadmin.
- Planes de prueba y 20 socios ficticios por gimnasio, con membresías en todos los estados de cobranza.
- Reproducible. Nunca se ejecuta automáticamente en producción. Ningún dato real de socios.

### 5. Autenticación
- Login, logout, refresh con rotación, revocación y detección de reutilización.
- Cambio de contraseña obligatorio en el primer login para usuarios con contraseña temporal.
- Plugins de Fastify: autenticación, contexto de gimnasio, roles.
- Rate limiting en login.
- Manejo centralizado de errores y logging estructurado sin datos sensibles.
- Auditoría de inicios de sesión fallidos repetidos.

### 6. Tests de seguridad
- Aislamiento multi-tenant sobre socios, planes y membresías (lista mínima de `CLAUDE.md`, sección 6).
- RLS bloquea aunque la aplicación omita el filtro de gimnasio.
- Transacciones concurrentes de distintos gimnasios no mezclan contexto.
- Usuario desactivado no puede iniciar sesión.
- Refresh token revocado no puede reutilizarse, y su reutilización revoca la familia.
- Los roles se respetan en los endpoints existentes.

## Criterios de aceptación
- [ ] `pnpm install` y `docker compose up` levantan el entorno desde cero siguiendo el README.
- [ ] Las migraciones se aplican desde cero sin errores.
- [ ] El seed crea los dos gimnasios con datos ficticios.
- [ ] Login, refresh, logout y cambio de contraseña funcionan vía API.
- [ ] RLS activo y demostrado por tests.
- [ ] Todos los tests de seguridad pasan contra PostgreSQL real.
- [ ] CI en verde.
- [ ] Lint, typecheck y build pasan.
- [ ] README y "Estado del proyecto" actualizados.

No iniciar el Sprint 1B sin mi aprobación.
