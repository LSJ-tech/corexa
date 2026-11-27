# Demo de COREXA en Render — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** publicar COREXA en `https://corexa.devquad.cl` (panel) y `https://api.corexa.devquad.cl` (API)
en Render gratis, con la base vacía y un superadmin inicial.

**Architecture:** Blueprint `render.yaml` con una base y dos Web Services. La API, al arrancar, prepara
los roles con el usuario dueño de Render, migra, crea el superadmin si no existe y levanta el servidor
con `corexa_app`, cuya URL deriva de la de migraciones.

**Tech Stack:** Render Blueprints, pnpm 12 + turbo, Fastify, Prisma 7, Next.js 16, Cloudflare (`cf`).

**Spec:** `docs/superpowers/specs/2026-11-27-render-demo-design.md`

## Global Constraints

- PostgreSQL 18; región `virginia`; planes `free`; base con `ipAllowList: []`.
- La API nunca se conecta con un rol que pueda saltarse RLS (`verificarRolSeguro` se mantiene).
- Ningún secreto en el repo: `generateValue` o `sync: false`.
- `NODE_ENV=production` solo en el comando de arranque, no en las variables del servicio.
- No se usa el seed en Render.
- Textos y mensajes en español; lint con `--max-warnings 0`.

## Review Focus

1. `DATABASE_APP_PASSWORD` con `+`, `/` o `=` (base64 de Render) → la URL derivada la codifica bien (test en la Task 1).
2. Reinicio después de que el superadmin cambió su contraseña → no se pisa (test en la Task 2).
3. `SUPERADMIN_EMAIL` con mayúsculas o espacios → se guarda normalizado, igual que el login (test en la Task 2).
4. Usuario de Render sin `CREATEROLE` → el arranque falla con un mensaje claro y la API no queda a medias (verificación en la Task 4).
5. Arranque repetido (el servicio gratis despierta muchas veces) → roles, migraciones y superadmin son idempotentes (verificación en la Task 4).

---

### Task 1: URL de la aplicación derivada

**Files:**
- Modify: `apps/api/src/config/env.ts`
- Test: `apps/api/tests/unit/config.test.ts`

**Interfaces:**
- Produces: `urlAplicacionDesde(env: NodeJS.ProcessEnv): string | undefined` (exportada), con el usuario fijo `USUARIO_APLICACION_RENDER = 'corexa_app'`. `cargarConfig` usa `env.DATABASE_URL ?? urlAplicacionDesde(env)`.

- [ ] **Step 1: tests que fallan** en `config.test.ts`:
  - `deriva DATABASE_URL desde la URL de migraciones`: `{ DATABASE_MIGRATION_URL: 'postgresql://duenio:secreto@db.interno:5432/corexa', DATABASE_APP_PASSWORD: 'clave', JWT_ACCESS_SECRET: 'x'.repeat(32) }` → `config.DATABASE_URL === 'postgresql://corexa_app:clave@db.interno:5432/corexa'`.
  - `codifica la clave derivada`: clave `'a+b/c='` → la URL contiene `corexa_app:a%2Bb%2Fc%3D@`.
  - `DATABASE_URL explícita tiene prioridad`: con las tres variables, gana `DATABASE_URL`.
  - `sin DATABASE_URL ni las dos variables` → `ErrorConfiguracion` que menciona `DATABASE_URL`.
- [ ] **Step 2:** `pnpm --filter @corexa/api test -- config` → FAIL.
- [ ] **Step 3:** implementar con `new URL()`, asignando `username` y `password` (la API URL codifica sola).
- [ ] **Step 4:** el mismo comando → PASS.
- [ ] **Step 5:** commit `feat(api): derivar DATABASE_URL del rol de la aplicación en Render`.

### Task 2: Superadmin inicial

**Files:**
- Create: `apps/api/src/modules/usuarios/superadmin-inicial.ts`
- Create: `apps/api/scripts/render/superadmin-inicial.ts` (entrada: lee el entorno y llama a la función)
- Test: `apps/api/tests/integracion/gestion/superadmin-inicial.test.ts`

**Interfaces:**
- Consumes: `hashearPassword` (`src/lib/password.ts`); el esquema de email compartido de `@corexa/shared` (el mismo que usa el login).
- Produces: `crearSuperadminInicial(prisma: PrismaClient, datos: { email: string; nombre: string; password: string }): Promise<'creado' | 'ya_existe'>`. Corre con el cliente del rol dueño.

- [ ] **Step 1: tests que fallan** (con el cliente de migraciones que ya usan los tests de integración):
  - `crea el superadmin si no hay ninguno`: devuelve `'creado'`; la fila tiene `rol = 'superadmin'`, `gimnasioId = null`, `debeCambiarPassword = true`, y `verificarPassword(hash, password)` es verdadero.
  - `no toca nada si ya existe un superadmin`: la segunda llamada, con otra clave, devuelve `'ya_existe'` y el hash no cambia.
  - `normaliza el correo`: `'  Admin@Ejemplo.CL '` se guarda como `'admin@ejemplo.cl'`.
  - `rechaza un correo inválido o una clave fuera de LARGO_MINIMO_PASSWORD..LARGO_MAXIMO_PASSWORD` sin escribir nada.
- [ ] **Step 2:** `pnpm test:integracion` → FAIL. Requiere el consentimiento de Prisma para resetear `corexa_test`; si no está, se le pide al usuario.
- [ ] **Step 3:** implementar. Revisar si existe algún superadmin (activo o no) y crear en una transacción. El script lee `SUPERADMIN_EMAIL` y `SUPERADMIN_PASSWORD_INICIAL` (obligatorias) y `SUPERADMIN_NOMBRE` (por defecto `'Superadmin'`), conecta con `conectarBD({ url: DATABASE_MIGRATION_URL })` y registra en el log `superadmin inicial: creado | ya existía`, sin el correo ni la clave.
- [ ] **Step 4:** `pnpm test:integracion` → PASS.
- [ ] **Step 5:** commit `feat(api): superadmin inicial para instalaciones nuevas`.

### Task 3: Roles en Render y comando de arranque

**Files:**
- Create: `apps/api/scripts/lib/roles.ts` (movido desde `preparar-bd.ts`: `ROL_GRUPO`, `existeRol`, `asegurarRol`)
- Modify: `apps/api/scripts/preparar-bd.ts` (importa de `lib/roles.ts`, sin cambiar su comportamiento)
- Create: `apps/api/scripts/render/preparar-roles.ts`
- Modify: `apps/api/package.json` (script `start:render`)

**Interfaces:**
- Produces: `start:render` = `tsx scripts/render/preparar-roles.ts && prisma migrate deploy && tsx scripts/render/superadmin-inicial.ts && NODE_ENV=production node dist/server.js`.

- [ ] **Step 1:** extraer las funciones de roles. `pnpm db:preparar` contra el Docker local → mismo mensaje "Roles y bases listos".
- [ ] **Step 2:** `preparar-roles.ts`:
  - Conecta con `DATABASE_MIGRATION_URL`.
  - Si `rolcreaterole` es falso, termina con código 1 y el mensaje `El usuario de la base no puede crear roles (CREATEROLE): COREXA no puede crear su rol sujeto a RLS.`
  - Si puede, asegura `corexa_aplicacion` (NOLOGIN, mismos atributos que `preparar-bd`) y `corexa_app` (LOGIN, mismos atributos, clave `DATABASE_APP_PASSWORD`).
  - Concede el grupo al rol de la aplicación, y `CONNECT, TEMPORARY` sobre la base actual al grupo. Sin `REVOKE ... FROM PUBLIC`: no se tocan los permisos que Render pueda usar.
- [ ] **Step 3:** `pnpm lint` y `pnpm typecheck` → sin errores.
- [ ] **Step 4:** commit `feat(api): preparar roles y arranque para Render`.

### Task 4: Blueprint, documentación y simulación local de Render

**Files:**
- Create: `render.yaml`
- Modify: `README.md` (sección nueva "Despliegue (demo en Render)"), `CLAUDE.md` (solo "Estado del proyecto")

**`render.yaml`** (valores fijos):
- `databases`: `corexa-demo-db`, `plan: free`, `region: virginia`, `postgresMajorVersion: '18'`, `databaseName: corexa`, `ipAllowList: []`.
- `corexa-api` (`type: web`, `runtime: node`, `plan: free`, `region: virginia`, `healthCheckPath: /salud`, `autoDeployTrigger: checksPass`, `domains: [api.corexa.devquad.cl]`):
  - build: `corepack enable && pnpm install --frozen-lockfile && pnpm turbo run build --filter=@corexa/api`.
  - start: `pnpm --filter @corexa/api start:render`.
  - variables: `DATABASE_MIGRATION_URL` (`fromDatabase` `connectionString`); `DATABASE_APP_PASSWORD`, `JWT_ACCESS_SECRET` y `SUPERADMIN_PASSWORD_INICIAL` (`generateValue`); `SUPERADMIN_EMAIL` (`sync: false`); `CORS_ORIGINS=https://corexa.devquad.cl`; `TRUST_PROXY=1`; `HOST=0.0.0.0`.
  - `buildFilter.paths`: `apps/api/**`, `packages/**`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `turbo.json`, `.node-version`.
- `corexa-admin` (igual tipo, plan, región y trigger; `domains: [corexa.devquad.cl]`):
  - build: `corepack enable && pnpm install --frozen-lockfile && pnpm turbo run build --filter=@corexa/admin`.
  - start: `pnpm --filter @corexa/admin exec next start --port $PORT --hostname 0.0.0.0`.
  - variable: `NEXT_PUBLIC_API_URL=https://api.corexa.devquad.cl`.
  - `buildFilter.paths`: los mismos, con `apps/admin/**` en lugar de `apps/api/**`.

- [ ] **Step 1: simulación de Render en el Docker local**, con el superusuario de `DATABASE_ADMIN_URL`:
  - Crear el rol `render_sim` (LOGIN, CREATEROLE, sin superusuario ni BYPASSRLS) y la base `corexa_render_sim` con dueño `render_sim`.
  - Con `DATABASE_MIGRATION_URL=postgresql://render_sim:…@127.0.0.1:5433/corexa_render_sim` más las variables de arriba (valores de prueba, `CORS_ORIGINS=https://corexa.devquad.cl`, `PORT=4200`), ejecutar `pnpm --filter @corexa/api build` y `start:render`.
  - Esperado: `/salud` responde 200. Login del superadmin → 200 con cambio de contraseña obligatorio. Un segundo `start:render` → "ya existía" y arranca igual.
  - Con un rol sin `CREATEROLE` → el mensaje del Step 2 de la Task 3 y código 1.
  - Al terminar, borrar `corexa_render_sim`, `render_sim` y el `corexa_app` de prueba.
- [ ] **Step 2:** build del panel con `NEXT_PUBLIC_API_URL=https://api.corexa.devquad.cl pnpm turbo run build --filter=@corexa/admin` → en `.next/static` aparece `api.corexa.devquad.cl` y no `localhost:4000`.
- [ ] **Step 3:** README (pasos del usuario, variables y limitaciones del plan gratis) y CLAUDE.md "Estado del proyecto" (decisiones de esta etapa, más el resultado de la verificación de `CREATEROLE` cuando se conozca).
- [ ] **Step 4:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:integracion` y `pnpm format:check` → todo en verde.
- [ ] **Step 5:** commit `feat: blueprint de Render para la demo` y `git push`. El CI debe quedar en verde.

### Task 5: Despliegue y DNS

- [ ] **Step 1:** el usuario recarga la pantalla del Blueprint, le pone nombre (`corexa-demo`), escribe `SUPERADMIN_EMAIL` y aplica.
- [ ] **Step 2:** revisar los logs de `corexa-api` con el usuario: esperado `superadmin inicial: creado` y `Server listening`. Si aparece el error de `CREATEROLE`, parar y replantear con el usuario.
- [ ] **Step 3:** con `cf`, en la zona `devquad.cl` (DNS only, `--dry-run` antes): CNAME `corexa` → host `onrender.com` de `corexa-admin`, y CNAME `api.corexa` → host `onrender.com` de `corexa-api`.
- [ ] **Step 4:** cuando Render emita los certificados: `curl https://api.corexa.devquad.cl/salud` → 200, y `https://corexa.devquad.cl/login` carga.
- [ ] **Step 5:** el usuario entra con su correo y la contraseña inicial, la cambia y crea Gimnasio Cosmos. Se actualizan el CLAUDE.md, el README y la memoria; commit y push.
