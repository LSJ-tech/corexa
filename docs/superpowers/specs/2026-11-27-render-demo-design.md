# Demo de COREXA en Render (plan gratis)

Fecha: 2026-11-27. Estado: propuesta, esperando aprobación.

## Para qué

Mostrar COREXA funcionando en internet sin depender del computador de desarrollo: el panel en
`https://corexa.devquad.cl`. La base parte **vacía, como una instalación nueva** (sin el seed de
desarrollo): solo existe la primera cuenta de superadmin, y desde el panel se crean los gimnasios,
sus administradores, planes, socios y staff. No es producción con clientes que dependan de ella.

## Objetivos, no objetivos y lo que la haría un fracaso

- **Objetivos:** panel y API públicos con HTTPS y dominio propio; login, dashboard, socios, planes y
  usuarios funcionando igual que en local; despliegue automático al subir a `main` con el CI en verde.
- **No objetivos:** recordatorios (Cron Job), correo, WhatsApp, pagos, respaldos y la app de socios.
- **Fracaso aunque "funcione":** que la API se conecte con un rol capaz de saltarse RLS, que algún
  secreto quede en el repo o que la cookie de sesión no funcione entre panel y API.

## Restricciones

- Plan gratis de Render: la base expira a los 30 días (más 14 de gracia) y no tiene respaldos. Los
  servicios se duermen tras 15 minutos sin tráfico y tardan cerca de 1 minuto en despertar. No hay
  paso previo al despliegue (`preDeployCommand`).
- CLAUDE.md: PostgreSQL 18 (las migraciones usan `uuidv7()`); la API no arranca si su rol puede saltarse
  RLS; dominio propio con subdominios del mismo sitio, porque `onrender.com` está en la Public Suffix List.
- El seed se niega a correr con `NODE_ENV=production` y contra hosts remotos sin
  `SEED_PERMITIR_HOST_REMOTO=si`.

## Enfoques considerados

1. **Render gratis con Blueprint (`render.yaml`)**: elegido por el usuario. $0, todo declarado en el
   repo y alineado con el CLAUDE.md.
2. **Render de pago (~USD 20/mes)**: sin dormirse y con base permanente. Se deja para cuando Cosmos use
   la ERP de verdad.
3. **Panel en Vercel y API en Render**: descartado. El CLAUDE.md fija Render y Vercel Hobby no admite
   uso comercial.

## Diseño

**Recursos (región `virginia`, la más cercana a Chile; los tres en la misma región):**

| Recurso | Tipo | Dominio |
|---|---|---|
| `corexa-demo-db` | PostgreSQL 18, plan `free` | — |
| `corexa-api` | Web Service Node, plan `free` | `api.corexa.devquad.cl` |
| `corexa-admin` | Web Service Node, plan `free` | `corexa.devquad.cl` |

**Base de datos y roles.** El usuario que crea Render es el dueño de la base y hace de rol de
migraciones. Al arrancar, la API ejecuta un script idempotente que, con ese usuario, crea o actualiza
el grupo `corexa_aplicacion` y el rol `corexa_app` (LOGIN, sin BYPASSRLS ni privilegios), con la clave
de `DATABASE_APP_PASSWORD`. Después corren `prisma migrate deploy` y el servidor, que sigue negándose a
arrancar si su rol puede saltarse RLS. Requiere que el usuario de Render tenga `CREATEROLE`; se
verifica apenas exista la base, y si no lo tiene se para y se replantea.

**Variables de la API:**
- `DATABASE_MIGRATION_URL`: desde la base (URL interna).
- `DATABASE_APP_PASSWORD` y `JWT_ACCESS_SECRET`: las genera Render.
- `DATABASE_URL`: no se define. La API la arma desde la URL de migraciones, cambiando el usuario por
  `corexa_app` y la clave por `DATABASE_APP_PASSWORD`. Es un cambio pequeño en `config/env.ts`, con tests.
- `CORS_ORIGINS=https://corexa.devquad.cl`, `TRUST_PROXY=1`, `HOST=0.0.0.0`. `NODE_ENV=production`
  se fija en el comando de arranque, para que la instalación sí traiga las dependencias de desarrollo
  (TypeScript, Prisma CLI y tsx).

**Variables del panel:** `NEXT_PUBLIC_API_URL=https://api.corexa.devquad.cl`, usada al compilar.

**Construcción:** `corepack enable` (pnpm 12.23.0 desde `packageManager`), instalación filtrada al
servicio y sus dependencias, y `turbo run build` filtrado. `buildFilter` para que la API se vuelva a
desplegar solo con cambios en API o shared, y el panel solo con cambios en el panel o shared.
`autoDeployTrigger: checksPass`, para desplegar solo con el CI en verde.

**Cookie.** Panel y API son subdominios de `devquad.cl` (el mismo sitio), así que la cookie
`__Secure-corexa_rt` (Secure, SameSite=Strict, solo para el host de la API) viaja en el refresh.

**DNS.** Dos CNAME en la zona `devquad.cl` en modo DNS only (como el resto de subdominios), creados con
`cf` y apuntando a los hosts `onrender.com` de cada servicio. Render emite los certificados.

**Base vacía y primera cuenta.** No se usa el seed. El mismo script de arranque, con el rol dueño, crea
un superadmin **solo si no existe ninguno**:
- correo en `SUPERADMIN_EMAIL` (`sync: false`: lo escribe el usuario en Render al crear el Blueprint);
- contraseña inicial en `SUPERADMIN_PASSWORD_INICIAL` (`generateValue`: se ve en el panel de Render);
- hash Argon2id con `hashearPassword`, `debe_cambiar_password = true` y sin gimnasio.

Si ya hay un superadmin no toca nada, así que no pisa la contraseña que se cambió después. Desde el
panel, el superadmin crea cada gimnasio junto con su administrador (ya existe:
`POST /v1/gimnasios`), y el administrador sigue con planes, socios y staff.

**Verificación antes de subir el `render.yaml`:** simular Render en el PostgreSQL local de Docker, con
un rol dueño con `CREATEROLE` y sin superusuario, y una base nueva. Ahí se prueban el script de roles y
del superadmin inicial (dos veces, para comprobar que es idempotente), las migraciones, el arranque con
`NODE_ENV=production` del build compilado y el login con cambio obligatorio de contraseña. También se
prueba el build del panel con la URL pública.

## Pasos que hace el usuario

1. En Render: **New → Blueprint**, elegir el repo `LSJ-tech/corexa` (dar acceso a la app de GitHub de
   Render si lo pide), escribir el correo del superadmin cuando lo pida (`SUPERADMIN_EMAIL`) y confirmar.
2. Indicar los hosts `onrender.com` de los dos servicios, si no se pueden deducir.
3. Entrar en `https://corexa.devquad.cl` con ese correo y la contraseña de `SUPERADMIN_PASSWORD_INICIAL`
   (Render → `corexa-api` → Environment), y cambiarla.

## Queda a criterio de quien implementa

- Cómo compartir las funciones de roles entre `preparar-bd.ts` y el script de Render.
- Los nombres exactos de los scripts de `package.json`.
- La sección "Despliegue" del README y el registro en "Estado del proyecto" del CLAUDE.md.

## Riesgos conocidos de la demo

- Roles y migraciones corren en el mismo contenedor que el servidor (el plan gratis no tiene paso
  previo). El servidor borra de su `process.env` la URL del dueño y las claves de arranque apenas lee
  la configuración (corrección de la revisión final); eso no protege ante una ejecución remota de
  código. En producción conviene moverlo a un paso previo de despliegue.
- La contraseña inicial del superadmin queda en el entorno de Render. Solo sirve hasta el primer
  ingreso, que obliga a cambiarla.
- La base no acepta conexiones externas (`ipAllowList: []`): solo la alcanzan los servicios de Render.
  Si algún día hay que entrar desde afuera, se abre temporalmente en Render.
