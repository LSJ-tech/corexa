# COREXA Gym

ERP SaaS para gimnasios pequeños y medianos en Chile: socios, membresías, pagos y cobranza, con recordatorios automáticos. Es el primer producto de la plataforma **COREXA**.

> Estado: Sprints 1A, 1B, 2 y 3 terminados. Base segura (multi-tenant con RLS, autenticación), panel para gestionar gimnasios, usuarios, planes y socios, importación desde Excel, pagos, WhatsApp manual, recordatorios de cobranza (con la tarea diaria sin activar en la demo), lista de morosos y recuperación de contraseña. El Sprint 4 espera aprobación. Detalle en la sección "Estado del proyecto" de [CLAUDE.md](CLAUDE.md).

## Cómo usarlo en tu computador

Con todo instalado (ver [Instalación](#instalación)):

```bash
docker compose up -d   # PostgreSQL
pnpm dev               # API + panel
```

La app móvil de socios todavía es un esqueleto y no arranca con `pnpm dev`. Cuando se necesite: `pnpm --filter @corexa/socios dev`.

Abre **http://localhost:3000** y entra con `admin.cosmos@example.com` y la contraseña de `SEED_PASSWORD` de tu `.env`. Desde el panel puedes:

- **Resumen del gimnasio:** cifras del día (ingresos del mes frente a los mismos días del mes anterior, renovaciones pendientes, socios activos, asistencias y vencimientos en 7 días), barra de la cartera por estado de cobranza, lo que requiere atención, próximos vencimientos y últimas llegadas. El dinero ingresado, el gráfico de 6 meses y los pagos por medio solo los ve el administrador. Fórmulas en [docs/superpowers/specs/2026-11-27-dashboard-ejecutivo.md](docs/superpowers/specs/2026-11-27-dashboard-ejecutivo.md).
- **Socios:** buscar por nombre (sin distinguir tildes ni eñes), RUT o teléfono, filtrar por estado, registrar un socio con su plan, ver su ficha y editarla. El listado muestra plan, vencimiento, días restantes o de atraso, estado de cobranza y la renovación pendiente.
- **Pagos:** en la ficha del socio, registrar un pago, ver el historial y (admin) anular el último.
- **Morosos:** quién pasó los días de gracia, cuánto lleva, la renovación pendiente y el último aviso.
- **Reportes** (admin y staff): cómo le fue al gimnasio en un mes, en pantalla y en Excel. Ver _Reportes_.
- **Configuración** (admin): días de aviso y de gracia del gimnasio.
- **Olvidé mi contraseña** (en el login): enlace por correo para elegir una nueva.
- **Importar socios** (admin): cargar los socios desde un Excel.
- **WhatsApp:** en la ficha de un socio vencido o moroso, abrir el mensaje listo para enviar.
- **Planes:** crear y editar planes (precio y duración). El entrenador solo los ve.
- **Usuarios** (admin): crear administradores, staff y entrenadores (cada uno recibe un correo para crear su contraseña), reenviarles el acceso y desactivarlos. Ver _Roles del gimnasio_.
- **Gimnasios** (superadmin, `superadmin@example.com`): crear gimnasios con su admin y activarlos o desactivarlos.

Para entrar desde el celular en la misma red, usa la IP del computador y agrégala a `CORS_ORIGINS`.

## Documentación

- [CLAUDE.md](CLAUDE.md): reglas permanentes del proyecto (arquitectura, seguridad, multi-tenant, reglas de negocio).
- [docs/marca.md](docs/marca.md): identidad de marca COREXA.
- [docs/sprints/](docs/sprints/): alcance de cada sprint.

## Arquitectura

Monorepo con pnpm workspaces y Turborepo:

| Paquete             | Qué es                                                          |
| ------------------- | --------------------------------------------------------------- |
| `apps/api`          | API REST con Fastify, Zod, Prisma 7 y PostgreSQL 18 con RLS     |
| `apps/admin`        | Panel de administración con Next.js (App Router) y Tailwind CSS |
| `apps/socios`       | App de socios con Expo (solo esqueleto, fuera del MVP)          |
| `packages/shared`   | Tipos, esquemas Zod y utilidades comunes a backend y frontend   |
| `packages/config-*` | Configuración compartida de TypeScript y ESLint                 |

## Requisitos

- **Node.js 24 LTS.** El repositorio trae `.node-version`. Con [fnm](https://github.com/Schniz/fnm) configurado con `--use-on-cd`, la versión cambia sola al entrar a la carpeta.
- **pnpm 12.23**, que se activa con Corepack (viene con Node): `corepack enable`.
- **Docker Desktop**, para el PostgreSQL de desarrollo.

## Instalación

```bash
corepack enable
pnpm install
cp .env.example .env        # reemplaza todas las claves de ejemplo por claves propias
docker compose up -d        # PostgreSQL 18 en 127.0.0.1:5433
pnpm db:preparar            # crea los roles y las bases (corexa, corexa_test, corexa_shadow)
pnpm db:migrate             # aplica las migraciones con el rol de migraciones
pnpm db:seed                # carga los datos ficticios de desarrollo
```

En `.env`, la clave de `DATABASE_ADMIN_URL` debe ser la misma de `POSTGRES_SUPERUSER_PASSWORD`, y las claves de las URL de test deben coincidir con las de desarrollo (son los mismos roles).

## Comandos

| Comando                 | Qué hace                                                                    |
| ----------------------- | --------------------------------------------------------------------------- |
| `pnpm dev`              | API en http://127.0.0.1:4000 y panel en http://localhost:3000               |
| `pnpm build`            | Compila todos los paquetes                                                  |
| `pnpm test`             | Tests unitarios                                                             |
| `pnpm test:integracion` | Tests contra PostgreSQL real (borra y recrea `corexa_test`)                 |
| `pnpm test:e2e`         | Tests en navegador (Playwright, escritorio y celular) contra `corexa_test`  |
| `pnpm lint`             | ESLint (falla con cualquier advertencia)                                    |
| `pnpm typecheck`        | Chequeo de tipos de TypeScript                                              |
| `pnpm format:check`     | Revisa el formato con Prettier (`pnpm format` lo corrige)                   |
| `pnpm generate`         | Genera el cliente de Prisma (lo hacen solos build, lint, typecheck y tests) |
| `pnpm db:preparar`      | Crea o actualiza los roles y las bases de datos                             |
| `pnpm db:migrate`       | Aplica las migraciones pendientes                                           |
| `pnpm db:seed`          | Carga (o vuelve a cargar) los datos ficticios de desarrollo                 |
| `pnpm db:reset`         | Borra la base de desarrollo y la recrea desde cero                          |
| `pnpm db:drift`         | Verifica que las migraciones coincidan con el esquema de Prisma             |

La API expone `GET /salud` para verificar que está viva.

Los E2E levantan la API con `FACTOR_LIMITES_AUTH=30`, que multiplica los límites por IP (menos el de la tablet de entrada): todas las pruebas salen de la misma IP y sin eso reciben 429. La API solo acepta esa variable con `NODE_ENV=test`: en cualquier otro caso no arranca.

## Datos de desarrollo (seed)

`pnpm db:seed` carga datos **ficticios**: no corresponden a ninguna persona ni gimnasio real. Se puede ejecutar las veces que quieras: borra lo que dejó la vez anterior y vuelve a crear exactamente lo mismo. Nunca corre con `NODE_ENV=production` ni contra una base que no sea local.

| Usuario                    | Rol        | Gimnasio                                               |
| -------------------------- | ---------- | ------------------------------------------------------ |
| `superadmin@example.com`   | superadmin | —                                                      |
| `admin.cosmos@example.com` | admin      | Gimnasio Cosmos                                        |
| `staff.cosmos@example.com` | staff      | Gimnasio Cosmos (debe cambiar su contraseña al entrar) |
| `admin.norte@example.com`  | admin      | Gimnasio Demo Norte                                    |
| `staff.norte@example.com`  | staff      | Gimnasio Demo Norte                                    |

Todos usan la contraseña de `SEED_PASSWORD` en tu `.env`.

Cada gimnasio tiene 3 planes y 20 socios con membresías en todos los estados de cobranza, incluidos los bordes: vence hoy, venció ayer, último día de gracia y primer día de moroso. Gimnasio Cosmos usa 3 días de aviso y 5 de gracia, y Demo Norte usa 5 y 3, para comprobar que los estados dependen de la configuración de cada gimnasio. Las fechas se calculan desde el día en que corres el seed. Los RUT son válidos pero del rango 40–49 millones, los teléfonos son `+569 0000 xxxx` y los correos usan `example.com`, un dominio reservado para ejemplos.

## Base de datos y aislamiento entre gimnasios

Cada gimnasio solo puede acceder a sus datos. Hay dos barreras:

1. **La aplicación** filtra siempre por el gimnasio del usuario autenticado, que sale del token y nunca de lo que envía el cliente.
2. **PostgreSQL con RLS (Row Level Security)**, que filtra aunque la aplicación olvide el filtro.

### Roles

| Rol                 | Quién lo usa            | Qué puede                                                                           |
| ------------------- | ----------------------- | ----------------------------------------------------------------------------------- |
| `corexa_migrador`   | Migraciones y seed      | Dueño de las tablas. Nunca lo usa la API.                                           |
| `corexa_app`        | La API (`DATABASE_URL`) | Miembro de `corexa_aplicacion`. Sujeto a RLS, sin `BYPASSRLS`, no es dueño de nada. |
| `corexa_aplicacion` | Grupo sin login         | Recibe los permisos que conceden las migraciones.                                   |

La aplicación no tiene permiso para borrar filas de negocio (la baja es lógica), ni para cambiar el `gimnasio_id` de ningún registro, ni para modificar la auditoría. La API verifica al arrancar que su rol no pueda saltarse RLS ([verificar-rol.ts](apps/api/src/lib/db/verificar-rol.ts)).

### Contexto por transacción

Toda consulta de negocio pasa por `enContexto` ([transaccion.ts](apps/api/src/lib/db/transaccion.ts)):

```ts
await enContexto(prisma, { usuarioId, gimnasioId }, async (tx) => {
  // aquí RLS solo deja ver y escribir datos de `gimnasioId`
  return tx.socio.findMany();
});
```

Dentro de una transacción ejecuta `set_config('app.gimnasio_id', ..., true)`. El `true` hace que la variable dure solo esa transacción: al terminar, la conexión vuelve limpia al pool y la siguiente consulta no hereda el gimnasio anterior. Sin contexto, RLS no deja ver nada. Una regla de ESLint impide importar el cliente de Prisma fuera de `src/lib/db`.

Las políticas, los permisos y las restricciones que Prisma no modela (CHECK y el índice único parcial de membresías) están en SQL en [prisma/migrations](apps/api/prisma/migrations). Los tests de [tests/integracion/seguridad](apps/api/tests/integracion/seguridad) prueban el aislamiento contra PostgreSQL real.

## Autenticación

| Método | Ruta                            | Acceso                                        | Qué hace                                                               |
| ------ | ------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------- |
| GET    | `/salud`                        | Pública                                       | La API responde                                                        |
| GET    | `/salud/lista`                  | Pública                                       | La API y la base de datos responden                                    |
| POST   | `/v1/auth/login`                | Pública (10 intentos cada 15 min por IP)      | Entrega el access token y deja el refresh token en una cookie HttpOnly |
| POST   | `/v1/auth/refresh`              | Cookie + `Origin` permitido                   | Rota el refresh token y entrega un access token nuevo                  |
| POST   | `/v1/auth/logout`               | Cookie + `Origin` permitido                   | Cierra la sesión (responde 204 aunque no haya sesión)                  |
| POST   | `/v1/auth/olvide-password`      | Pública (3 por hora por IP y por correo)      | Pide el enlace de recuperación; la respuesta es siempre la misma       |
| POST   | `/v1/auth/restablecer-password` | Pública (10 cada 15 min por IP)               | Cambia la contraseña con el token del enlace                           |
| POST   | `/v1/auth/cambiar-password`     | Con sesión, aunque la contraseña sea temporal | Cambia la contraseña y cierra las sesiones de otros dispositivos       |
| GET    | `/v1/auth/yo`                   | Con sesión, aunque la contraseña sea temporal | Datos del usuario y de su gimnasio                                     |

- **Access token:** JWT HS256 de 15 minutos. Contiene solo los ids de usuario, gimnasio y familia de sesión, y el rol. El panel lo guarda en memoria, nunca en `localStorage`, y lo envía en `Authorization: Bearer`.
- **Refresh token:** valor aleatorio de 256 bits. En la base se guarda solo su SHA-256. Viaja en la cookie `corexa_rt` (`__Secure-corexa_rt` en producción): HttpOnly, SameSite=Strict, ruta `/v1/auth`. Se rota en cada uso. Si se vuelve a usar un token ya rotado (posible robo), se revocan todas las sesiones de esa familia y queda en la auditoría. La excepción es un margen de 30 segundos mientras su reemplazo no se haya usado, por si la respuesta se perdió al recargar o por un corte ([diseño](docs/superpowers/specs/2026-12-29-margen-renovar-sesion-design.md)).
- **En cada request** se verifica en la base que el usuario, el gimnasio y la sesión sigan activos. Cerrar sesión o desactivar a alguien corta el acceso de inmediato.
- **Toda ruta es protegida por defecto.** Las públicas se marcan con `config: { publica: true }`. Los permisos por rol salen de [packages/shared/src/permisos.ts](packages/shared/src/permisos.ts), la tabla de la sección 7 del CLAUDE.md, y se exigen con `requierePermiso(...)`.
- **Contraseñas:** Argon2id, de 10 a 128 caracteres. Tras 5 intentos fallidos la cuenta se bloquea 15 minutos y queda en la auditoría. El mensaje de error es siempre el mismo, para no revelar si una cuenta existe.
- **Contraseña temporal:** con `debeCambiarPassword`, solo se puede usar `/yo`, `/cambiar-password` y `/logout`. Las demás rutas responden 403 `CAMBIO_PASSWORD_REQUERIDO`.
- **Página pedida sin sesión:** quien abre una página del panel sin haber entrado (por ejemplo, desde el botón de un correo) llega a ella después de ingresar, si es una entrada del menú que su rol puede ver; si no, a su página de siempre. Se recuerda solo en esa pestaña, nunca en la dirección, y no se salta el cambio de contraseña ni los términos.
- **Al arrancar,** la API verifica que su rol de base de datos no pueda saltarse RLS. Si puede, no arranca.

Prueba rápida con `curl`, con la API en `pnpm dev` y el seed cargado:

```bash
curl -s -c cookies.txt -H 'content-type: application/json' \
  -d '{"email":"admin.cosmos@example.com","password":"TU_SEED_PASSWORD"}' \
  http://127.0.0.1:4000/v1/auth/login
curl -s -H "authorization: Bearer ACCESS_TOKEN" http://127.0.0.1:4000/v1/auth/yo
curl -s -b cookies.txt -c cookies.txt -H 'origin: http://localhost:3000' -X POST http://127.0.0.1:4000/v1/auth/refresh
```

## API de gestión

| Método           | Ruta                               | Permiso       | Qué hace                                                                                |
| ---------------- | ---------------------------------- | ------------- | --------------------------------------------------------------------------------------- |
| GET / POST       | `/v1/gimnasios`                    | superadmin    | Lista gimnasios / crea uno con su admin (contraseña temporal)                           |
| PATCH            | `/v1/gimnasios/:id/estado`         | superadmin    | Activa o desactiva (desactivar revoca las sesiones)                                     |
| GET / POST       | `/v1/usuarios`                     | admin         | Lista usuarios del gimnasio / crea uno (admin, staff o entrenador) y le envía el correo |
| PATCH            | `/v1/usuarios/:id`                 | admin         | Edita o desactiva un usuario (revoca sus sesiones)                                      |
| POST             | `/v1/usuarios/:id/reenviar-acceso` | admin         | Vuelve a enviar el botón para crear la contraseña                                       |
| GET              | `/v1/planes`                       | admin y staff | Lista planes con sus membresías vigentes                                                |
| POST / PUT       | `/v1/planes`, `/:id`               | admin         | Crea o edita un plan                                                                    |
| GET              | `/v1/socios`                       | admin y staff | Lista con búsqueda (`q`), estado de cobranza y paginación                               |
| GET / POST / PUT | `/v1/socios`, `/:id`               | admin y staff | Ficha, alta con membresía inicial (y primer pago) y edición                             |
| PUT              | `/v1/socios/:id/vencimiento`       | admin         | No cobrar meses o días, o cambiar el vencimiento                                        |
| GET              | `/v1/socios/:id/vencimientos`      | todos         | Cambios de vencimiento sin un pago y lo que espera aprobación                           |
| PUT              | `/v1/socios/:id/rut`               | admin y staff | Completa el RUT de un socio que está con RUT pendiente                                  |
| GET              | `/v1/morosos`                      | admin y staff | Socios morosos, 50 por página, con su último aviso                                      |
| GET / PATCH      | `/v1/configuracion`                | admin y staff | Días de aviso y de gracia                                                               |
| GET, PUT, DELETE | `/v1/configuracion/logo`           | admin y staff | El logo del gimnasio, que es el ícono de Mi carnet                                      |
| GET              | `/v1/dashboard`                    | admin y staff | Socios activos por estado de cobranza                                                   |
| GET / POST       | `/v1/socios/:id/pagos`             | admin y staff | Historial de pagos / registra un pago                                                   |
| POST             | `/v1/pagos/:id/anular`             | admin         | Anula el último pago válido de la membresía                                             |
| GET              | `/v1/importaciones/plantilla`      | admin         | Descarga la plantilla `.xlsx`                                                           |
| POST             | `/v1/importaciones/vista-previa`   | admin         | Revisa el archivo sin guardar nada                                                      |
| POST             | `/v1/importaciones`                | admin         | Importa las filas válidas; exige los conteos de la revisión                             |

El estado de cobranza sale de la vista `v_estado_socios`, que se calcula con la fecha de hoy en Chile y la configuración de cada gimnasio. Todas las altas y ediciones quedan en la auditoría con el antes y el después. El superadmin opera con un contexto explícito y auditado; sin él no ve datos de los gimnasios.

## Mayúscula inicial en nombres y planes

Nombres y apellidos de socios y nombres de planes se guardan con la inicial en mayúscula (alta, edición,
importación y solicitudes de plan): `JUAN PÉREZ` queda `Juan Pérez`. Lo que ya mezcla mayúsculas y minúsculas se
respeta (`McDonald`, `Pase VIP`) y no se agregan tildes. Un plan escrito todo en mayúsculas no distingue siglas
(`PLAN VIP` queda `Plan Vip`). La regla está en `packages/shared/src/nombres.ts`.

## Importación desde Excel

Solo el administrador. En **Importar socios** se descarga la plantilla, se revisa el archivo (vista previa, sin guardar nada) y se confirma.

**Archivo:** `.xlsx` de hasta 2 MB y 2.000 filas. Se lee solo la primera hoja. La primera fila lleva los encabezados, en cualquier orden y sin distinguir mayúsculas ni tildes; si falta una columna o sobra una desconocida, se rechaza el archivo completo. Las filas vacías se ignoran.

| Columna              | Regla                                                                                                                         |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| RUT                  | Opcional; si viene, válido, en cualquier formato (se guarda como `12345678-5`). Vacío deja al socio con **RUT pendiente**     |
| Nombre               | Obligatorio, de 2 a 80 caracteres                                                                                             |
| Apellido             | Opcional; si viene, de 2 a 80 caracteres                                                                                      |
| Teléfono             | Opcional; si viene, número chileno válido                                                                                     |
| Correo               | Opcional; si viene, válido                                                                                                    |
| Plan                 | Opcional: nombre de un plan **activo** del gimnasio (sin distinguir mayúsculas). Va junto con la fecha de vencimiento o no va |
| Fecha de vencimiento | Opcional, junto con el plan: celda de fecha o texto `dd-mm-aaaa`; puede estar en el pasado                                    |
| Acepta WhatsApp      | "Sí" o "No". Vacío es "No". "Sí" exige un celular                                                                             |
| Acepta correo        | "Sí" o "No". Vacío es "No". "Sí" exige un correo                                                                              |

- La vista previa separa las filas que se importarán, las que tienen error (por fila y columna) y los socios que ya existen.
- **Un socio que ya existe (mismo RUT, activo o no) se omite y no se modifica.** Para corregirlo se edita su ficha.
- Un RUT repetido dentro del archivo deja con error todas sus filas. Si alguna de las filas no trae RUT, lo mismo pasa con dos filas de la misma persona (regla de abajo).
- **Sin RUT**, es la misma persona si coincide el nombre (sin distinguir mayúsculas ni tildes) y: el teléfono, con el mismo apellido o faltando en uno; o, si a alguno le falta el teléfono, exactamente el mismo apellido. Un socio que ya existe se omite, así que volver a subir el archivo no duplica a nadie. Una fila **con** RUT que coincide así con un socio pendiente da error y no se importa: el RUT se completa en el panel.
- Se importan solo las filas válidas, todas en **una transacción**: si algo falla al guardar, no se guarda nada.
- Al confirmar, la API vuelve a leer y validar el archivo. El panel envía los conteos que mostró (`?validas=45&errores=3&existentes=2`, obligatorios): si ya no coinciden (por ejemplo, alguien registró uno de esos socios o se desactivó un plan), responde 409 "La revisión cambió; vuelve a revisar el archivo. No se guardó nada."
- Con plan, el socio queda con su membresía: inicio = vencimiento − duración del plan. Sin plan queda **Sin plan** (filtro en Socios) y se le asigna desde la ficha, que antes de guardar muestra el vencimiento y lo que quedaría debiendo. **No se crean pagos.**
- Un socio sin plan no aparece en Morosos ni recibe recordatorios; sin teléfono no recibe WhatsApp. "Nuevo socio" sigue exigiendo apellido y teléfono, y al editar no se pueden borrar los que existen.
- La importación queda registrada (con el detalle de errores) y auditada, con los ids de los socios creados.

### RUT pendiente

Diseño: [docs/superpowers/specs/2026-12-06-rut-pendiente-importacion.md](docs/superpowers/specs/2026-12-06-rut-pendiente-importacion.md). **Nuevo socio** sigue exigiendo el RUT: solo la importación admite dejarlo vacío.

- La base le asigna un RUT provisorio, inválido a propósito, que no sale de la base: ninguna pantalla, respuesta de la API, exportación ni registro de auditoría lo muestra (la columna del RUT en los Excel queda en blanco).
- En **Socios** aparece "RUT pendiente"; el filtro **RUT → Sin RUT** lista los que faltan y dice cuántos son. El botón **Completar RUT** (en la fila o en la ficha) lo guarda; una vez completo, se corrige desde _Editar datos_.
- Lo puede hacer quien gestiona socios (administrador, staff y entrenador).
- Mientras falte, el socio **no puede marcar en el cartel** de entrada (pide el RUT); sí con su código QR o desde recepción.

**Protecciones al leer el archivo** (no es de fiar): se lee en un hilo aparte, con memoria y tiempo limitados, y de a uno (si hay otro en curso, la API responde 429). Antes se rechaza un archivo que descomprima más de 10 MB, que tenga filas más allá de la 20.000 o columnas más allá de la 100 (en cualquier hoja). En las filas que se leen, las de la primera hoja, también se rechazan las celdas de más de 1.000 caracteres. Las fórmulas no se evalúan.

## Pagos y anulación

Admin y staff registran pagos desde la ficha del socio. Todo pago es completo (no hay pagos parciales).

- **Monto:** viene con el precio vigente del plan y se puede cambiar (descuentos); siempre mayor que 0.
- **Medio:** efectivo, transferencia, tarjeta o link. La referencia es opcional.
- **Fecha:** hoy por defecto; hasta 7 días atrás, nunca futura ni anterior al último pago válido.
- **Nuevo vencimiento:** en un plan por días, si en la fecha del pago el plan seguía vigente, vencimiento anterior + duración; si no, fecha del pago + duración. En un plan **por meses**, cada pago suma uno o más meses al vencimiento actual, nunca desde la fecha del pago (ver [Meses atrasados](#meses-atrasados-se-cobran-en-orden)). El panel lo muestra antes de confirmar.
- Se puede registrar a un socio inactivo si conserva su membresía.

**Anulación** (solo admin, con motivo de 5 a 300 caracteres): se anula únicamente el **último pago válido** de la membresía, y el vencimiento vuelve al anterior. Si el vencimiento cambió después de ese pago, se rechaza. El pago nunca se borra ni se "des-anula". Registro y anulación ocurren en una transacción, con auditoría.

**Aviso de pago con la misma fecha:** si el socio ya tiene un pago no anulado con la misma fecha de pago (en cualquiera de sus membresías, aunque cambien el monto o el medio), la API responde 409 (`PAGO_REPETIDO`) y no registra nada. El panel muestra el aviso y el botón **Registrar de todos modos**, que reenvía con `confirmarPagoRepetido: true`; cambiar el monto, la fecha, el medio o la referencia anula la confirmación. La auditoría anota los pagos confirmados así (`confirmadoComoRepetido`). La revisión ocurre con la membresía bloqueada: de dos envíos iguales y simultáneos, uno se registra y el otro recibe el aviso.

La API **no es idempotente** al registrar pagos: dos llamadas **confirmadas** crean dos pagos. El panel impide el doble envío y, si no pudo confirmar el resultado, pide revisar el historial antes de reintentar.

Ejemplos de anulación en [la política aprobada](docs/superpowers/specs/2026-11-27-sprint-2-politicas.md).

## Cobro en línea

Los socios de un gimnasio con plan **Pro** pagan su mensualidad desde un enlace, con Mercado Pago. La plata llega directo a la cuenta de Mercado Pago del gimnasio (Corexa no la toca ni cobra comisión; la comisión de Mercado Pago la absorbe el gimnasio) y, cuando Mercado Pago confirma el pago, el vencimiento del socio se mueve solo. Diseño: [2026-12-13-pago-en-linea-design.md](docs/superpowers/specs/2026-12-13-pago-en-linea-design.md).

**Está publicado y encendido en producción** (`PAGOS_MODO=real`, desde el 2026-12-14) y probado de punta a punta con un gimnasio de prueba. Antes de darle el plan Pro a un gimnasio real hay que cerrar lo pendiente de [Antes de abrirlo a socios](#antes-de-abrirlo-a-socios). Lo que se supone sobre Mercado Pago **no está confirmado en su documentación** (§8 del diseño): hay que revisarlo.

### Cómo se usa

1. **Superadmin:** en **Planes comerciales**, marca **Cobro en línea (plan Pro)** en el plan y asígnalo al gimnasio.
2. **Administrador del gimnasio:** en **Configuración → Cobro en línea**, **Conectar con Mercado Pago** (con la cuenta del negocio) y enciende el interruptor. El usuario de soporte no puede hacerlo. Mientras haya pagos en curso, Corexa no deja desconectar la cuenta ni cambiarla por otra ([Cómo apagarlo](#cómo-apagarlo)).
3. **Recepción:** en la ficha del socio, **Copiar enlace de pago** y mandarlo. También va en el WhatsApp manual y, como botón **Pagar**, en los correos de aviso. **Generar enlace nuevo** anula el anterior.
4. **Socio:** abre el enlace, ve lo que debe, elige cuántos meses y paga. Al día no puede pagar por adelantado; congelado, inactivo o sin plan le pide ir a recepción.
5. **Cobros en línea** (menú): lo que no se pudo registrar solo queda **Por revisar** (por ejemplo, si pagó en recepción entre medio). Ahí se decide si se devuelve la plata en Mercado Pago o se registra a mano. **Devolver dinero se hace en Mercado Pago**, no en Corexa, y anular un pago en Corexa no devuelve la plata. **Ojo:** si un cobro ya está **Por revisar** o **Resuelto**, Corexa no se entera si después se devuelve ese dinero o el socio lo desconoce ante su banco: hay que estar atento a los correos de Mercado Pago.

El correo solo llega a quien lo aceptó: para que sirva hay que completar correos y consentimientos.

### Crear la aplicación en Mercado Pago

Se crea **una sola aplicación de Corexa, a nombre de la SpA de DevQuad**, en el panel de desarrolladores de Mercado Pago (Chile). Si después se cambia por otra, cada gimnasio tendría que volver a conectar su cuenta.

| Qué pide Mercado Pago                                        | Valor                                                                                                                   |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Producto                                                     | Checkout Pro, con autorización de terceros (OAuth)                                                                      |
| URL de redirección (a donde vuelve el gimnasio al autorizar) | `https://app.corexa.cl/configuracion/cobro-en-linea/conectado`                                                          |
| URL de avisos (webhooks)                                     | No se configura: Corexa la manda en cada cobro (`https://api.corexa.cl/v1/cobro-en-linea/avisos/<código del gimnasio>`) |

El socio, al terminar de pagar, vuelve a `https://app.corexa.cl/pagar/<su código>/resultado`. De la aplicación se copian el **Client ID** y el **Client Secret** de producción.

### Variables en Render

Render **no comparte variables** entre servicios: hay que cargarlas en `corexa-api` **y** en la tarea `corexa-recordatorios`, con los mismos valores.

| Variable           | `corexa-api`               | `corexa-recordatorios`     | Qué es                                               |
| ------------------ | -------------------------- | -------------------------- | ---------------------------------------------------- |
| `PAGOS_MODO`       | [render.yaml](render.yaml) | [render.yaml](render.yaml) | `apagado` o `real`. En producción, `fake` no arranca |
| `API_URL`          | [render.yaml](render.yaml) | [render.yaml](render.yaml) | `https://api.corexa.cl`, donde avisa Mercado Pago    |
| `MP_CLIENT_ID`     | a mano                     | a mano                     | De la aplicación de Mercado Pago                     |
| `MP_CLIENT_SECRET` | a mano                     | a mano                     | De la aplicación. Secreto                            |
| `MP_CLAVE_CIFRADO` | a mano                     | a mano                     | Clave que cifra los tokens de cada gimnasio. Secreto |

- **A mano** quiere decir en Render → servicio → **Environment**: con el Blueprint ya creado, Render no las pide solo.
- `MP_CLAVE_CIFRADO` se genera una vez con `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. **Guárdala en un lugar privado y no la cambies**: con otra clave no se pueden leer las conexiones guardadas y cada gimnasio tendría que desconectar y volver a conectar.
- **No definas `MP_WEBHOOK_SECRET`** hasta comprobar, en una prueba real, que los avisos de un cobro hecho con la cuenta de un gimnasio llegan firmados con ese secreto. Si la firma no coincide, Corexa rechaza los avisos. Sin la variable igual es seguro: nunca se cree el contenido de un aviso, se consulta cada pago a Mercado Pago.
- La tarea de recordatorios solo corre si `CORREO_MODO=real` ([Encender los avisos en Render](#encender-los-avisos-en-render)). Es el respaldo si un aviso de Mercado Pago no llega: revisa los cobros de las últimas 48 horas en cada corrida.

En tu computador y en las pruebas se usa `PAGOS_MODO=fake`: no se llama a Mercado Pago (para conectar y encender hace falta además `MP_CLAVE_CIFRADO` en el `.env`).

### Encenderlo

En este orden:

1. En Render, carga `MP_CLIENT_ID`, `MP_CLIENT_SECRET` y `MP_CLAVE_CIFRADO` en **los dos** servicios, `corexa-api` y `corexa-recordatorios`, con los mismos valores. Copia la clave completa: si está mal escrita, **el servicio no arranca**.
2. En [render.yaml](render.yaml), cambia `PAGOS_MODO` de `apagado` a `real` en **los dos** bloques (`corexa-api` y `corexa-recordatorios`).
3. Abre un PR con ese cambio y fusiónalo a `main`.

Cambiarlo solo en el panel de Render **no sirve**: la próxima sincronización del Blueprint vuelve a poner el valor que dice el archivo.

### Probar con cuentas de prueba

Ya [encendido](#encenderlo) y con **solo un gimnasio de prueba** con el plan Pro (ningún gimnasio real lo tiene todavía, así que nadie más puede cobrar):

1. En el panel de desarrolladores de Mercado Pago, crea dos cuentas de prueba: una vendedora y una compradora (confirma en su documentación cómo se usan con OAuth y qué tarjetas de prueba sirven en Chile).
2. En el gimnasio de prueba, conecta la cuenta vendedora y enciende el cobro.
3. Crea un socio ficticio con meses atrasados, abre su enlace y paga con la cuenta compradora.
4. Comprueba: la página dice **Pago recibido**, la ficha muestra el nuevo vencimiento y el historial dice **Pago en línea · Mercado Pago**.
5. Repite con un pago rechazado, y con un pago en recepción entre medio (tiene que quedar **Por revisar**).

### Antes de abrirlo a socios

1. Crear la aplicación de Mercado Pago a nombre de la SpA.
2. [Encenderlo](#encenderlo): variables en Render y `PAGOS_MODO=real`. **Hecho** el 2026-12-14 (PR #40).
3. Probar con cuentas de prueba. **Hecho** el 2026-12-14, con un gimnasio de prueba.
4. Hacer **un pago real pequeño** desde la cuenta de un gimnasio de prueba y **devolverlo** en Mercado Pago. **Hecho** el 2026-12-14.
5. Recién ahí, dar el plan Pro al gimnasio real, para que conecte su cuenta y encienda el cobro.

Los pasos 3 y 4 se hacen con `PAGOS_MODO=real`: hasta el paso 5 solo el gimnasio de prueba debe tener el plan con cobro en línea. Además, antes de empezar: confirmar lo pendiente de la §8 del diseño y que la revisión legal apruebe el texto de términos propuesto (§13).

Al publicar: esta versión aplica migraciones, y desde el **primer pago en línea** la API ya no se puede volver a una versión anterior. Un cambio en `render.yaml` se despliega por _Blueprint sync_ sin esperar el CI.

### Cómo apagarlo

Casi siempre conviene apagar **solo el gimnasio con problemas**, con su interruptor:

- **Un gimnasio:** Configuración → Cobro en línea → apagar el interruptor. No se crean cobros nuevos y los pagos que ya venían en camino se siguen confirmando.
- **Un plan:** si el gimnasio pasa a un plan sin cobro en línea, los enlaces muestran "no disponible"; no se borra nada y lo ya pagado se aplica igual.
- **Todo (emergencia):** `PAGOS_MODO=apagado` en [render.yaml](render.yaml), en la API y en la tarea, con PR y fusión a `main` (igual que para [encenderlo](#encenderlo)). Mientras esté apagado, Corexa le contesta a Mercado Pago que avise más tarde, y ningún pago se registra solo.

Después de volver a encender un apagado total, entra a **Cobros en línea** de cada gimnasio y aprieta **Revisar ahora** en:

- cada **Sin pagar todavía** o **Pago rechazado** de más de 48 horas (los más nuevos los revisa la tarea de recordatorios, si está corriendo);
- los **Pagado y registrado** recientes, si mientras estaba apagado se devolvió algún pago.

La lista muestra los últimos 30 días: si estuvo apagado más tiempo, compara además con los movimientos de Mercado Pago.

**Desconectar** (o cambiar de cuenta) no se puede mientras haya pagos en curso, porque sin esa conexión no se podrían confirmar. Corexa avisa: "Hay pagos en curso. Apaga el cobro y vuelve a intentarlo en unas horas." Un cobro deja de contar 2 horas después de vencer (vence a la hora de creado).

## Cobro automático

Diseño: [2026-12-15-cobro-automatico-design.md](docs/superpowers/specs/2026-12-15-cobro-automatico-design.md) (la §12 dice dónde lo construido se aparta del diseño). Plan: [2026-12-15-cobro-automatico.md](docs/superpowers/plans/2026-12-15-cobro-automatico.md). Migraciones `20261220000000` (suscripciones de cobro, interruptor por gimnasio y la función `cobro_automatico`) y `20261220000100` (marcas del aviso de subida de monto).

El socio inscribe su tarjeta **una vez**, en la página de Mercado Pago, y Mercado Pago le cobra su mensualidad en cada vencimiento. Cada cargo aprobado se aplica solo, con las reglas de siempre: paga **un periodo** y se suma al vencimiento actual. La tarjeta nunca pasa por Corexa; el dinero llega directo a la cuenta de Mercado Pago del gimnasio, como en el [cobro en línea](#cobro-en-línea), y la comisión la absorbe el gimnasio.

**Estado:** construido, probado con el proveedor simulado (`PAGOS_MODO=fake`) y **publicado apagado** el 2026-12-24 (PR #44): ningún plan comercial de producción incluye la función todavía. **Nunca se ha hecho un cargo real**: el formato de los cargos es provisional hasta la [prueba real pequeña](#antes-de-abrirlo-a-un-gimnasio-real).

### Cómo se enciende

1. **Superadmin:** en **Planes comerciales**, marca **Cobro automático (plan Pro)** en el plan. Exige tener marcado **Cobro en línea (plan Pro)**: sin él, la API responde 400. Asigna ese plan al gimnasio.
2. **Administrador del gimnasio:** el cobro en línea tiene que estar conectado y encendido ([Cómo se usa](#cómo-se-usa)). Luego, en **Configuración → Cobro en línea**, enciende el interruptor **Cobro automático**. Nace apagado y el usuario de soporte no puede cambiarlo.
3. **Quién puede inscribirse:** solo socios con un plan **por meses** (el periodo de la suscripción es la duración del plan), activos, al día o por vencer, con vencimiento **desde mañana** (el mismo día del vencimiento solo ven el pago normal; Mercado Pago toma una fecha de inicio futura). Un socio vencido o moroso ve "Ponte al día para activar el cobro automático."
4. **Monto mínimo: $950 por periodo** (lo que exige Mercado Pago, con el precio especial incluido). Con menos, la opción no aparece y, si el precio de un socio ya inscrito baja de $950, su cobro automático se cancela.

Planes por días, socios congelados, inactivos o sin plan quedan como hoy, sin la opción.

### Qué ve cada uno

**El socio**, en su página de pago (`/pagar/<código>`):

| Su situación                                        | Qué ve                                                                                                                                                                                                                                             |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Al día o por vencer, plan por meses, función activa | Además de "Pagar", la opción **Pagar automático cada periodo**: escribe su correo, ve "Se cobrará $X cada N mes(es) en tu tarjeta, a partir del dd-mm-aaaa, hasta que lo canceles" y va a Mercado Pago a inscribir la tarjeta                      |
| Al volver de Mercado Pago                           | `/pagar/<código>/automatico` dice **Cobro automático activado**, "Estamos confirmando tu inscripción" (consulta cada 5 segundos hasta un minuto) o **No se pudo activar**. Corexa pregunta a Mercado Pago; no le cree a lo que traiga la dirección |
| Vencido o moroso                                    | Solo "Pagar" y "Ponte al día para activar el cobro automático."                                                                                                                                                                                    |
| Ya inscrito                                         | "Cobro automático activo: próximo cargo $X el dd-mm-aaaa" y **Cancelar cobro automático** (pide confirmar). Si un cargo falló y quedó vencido o moroso, también ve "Pagar" para ponerse al día con el enlace normal                                |
| Inscrito, pero el gimnasio ya no ofrece la función  | **Solo cancelar**: "Por ahora no puedes pagar desde este enlace. Acércate a recepción." y el botón para cancelar. El socio siempre puede cancelar, aunque no haya conexión con Mercado Pago                                                        |

Si Mercado Pago no alcanza a recibir la cancelación, el socio ve que quedó guardada y que Mercado Pago **puede seguir cobrando** hasta que la reciba; puede cancelarla también dentro de su cuenta de Mercado Pago. Cancelar desde Mercado Pago también vale: Corexa se entera por la tarea.

**Administrador y staff** (el **entrenador** solo mira):

- En la **ficha**, la tarjeta **Cobro automático**: estado (activo, pausado o cancelado), monto, próximo cargo, una subida de monto pendiente con la fecha desde la que rige, un aviso si la suscripción está "desalineada" (hay un cambio que todavía no llegó a Mercado Pago; la tarea lo reintenta) y el botón **Cancelar cobro automático**. Cancelar pide el permiso de anular pagos: el entrenador recibe 403.
- En **Socios**, el filtro **Con cobro automático** (aparece solo si hay alguno).
- Al **registrar un pago a mano** a un socio con cobro automático activo, la ventana avisa: "Este socio tiene cobro automático; si pagas aquí, el próximo cargo igual se hará." Ese cargo llegará y quedará **Por revisar**; hay que devolverlo en Mercado Pago.
- En **Cobros en línea**, los cargos automáticos llevan la etiqueta **Automático** y los que no se pudieron aplicar quedan **Por revisar** ([motivos](#qué-hacer-con-cada-cargo-por-revisar)).

**Invitación desde recepción.** El gimnasio no puede inscribir la tarjeta por el socio (la pone y la autoriza él en Mercado Pago), pero sí invitarlo por correo:

- En **Nuevo socio**, la casilla **Enviar invitación al cobro automático**, desmarcada. Aparece solo si el gimnasio tiene la función y el interruptor encendidos, el plan es por meses y el vencimiento con que queda el alta es desde mañana. Se puede marcar solo si el socio tiene correo y **acepta correo**; si no, se ve deshabilitada con el motivo.
- En la **ficha**, la tarjeta **Invitación al cobro automático** con su botón, para socios que ya existen (misma regla de la página de pago, con correo y consentimiento). Lo usan administrador, staff y **entrenador**: es solo un correo.
- **Un correo por socio por día**; el segundo intento dice "Ya le enviaste la invitación hoy." Si el correo no sale, no gasta el día. Un correo que falla no bloquea el alta.
- El correo lleva un botón a `/pagar/<código>` (no directo a Mercado Pago), así que no vence. No lleva RUT ni teléfono. Se audita (`cobro_automatico.invitar`) sin el correo.
- **La casilla no es el consentimiento**: solo dice que el socio pidió la invitación. Consiente él al autorizar en Mercado Pago, después de leer el monto y la fecha. La importación desde Excel nunca manda invitaciones.

**El superadmin:**

- Al **editar la suscripción** de un gimnasio y elegir un plan que no trae la función, ve **"Se cancelarán N cobros automáticos"** (o "Se cancelará 1 cobro automático"), y lo mismo al anular un pago de suscripción que devuelve a un plan sin la función. Al confirmar, se cancelan todos.
- **Quitar la función a un plan comercial** (o quitarle el cobro en línea) con cobros vivos en algún gimnasio responde **409**: "Hay N cobros automáticos activos en M gimnasios con este plan. Cambia de plan a esos gimnasios antes de quitarle la función." No cancela nada en masa: primero hay que mover a esos gimnasios a otro plan.

### Qué hacer con cada cargo "Por revisar"

Un cargo **nunca se anula solo**. Si no se puede aplicar, el dinero ya llegó y el cobro queda en **Cobros en línea → Por revisar** con su motivo, sin mover el vencimiento. El administrador decide: **devolver el dinero en Mercado Pago**, o **registrar el pago a mano** si el socio sí debía eso, y marcar como **resuelto**. Devolver un cargo **no cancela la suscripción**: el mes siguiente llegará otro. Si el socio ya no quiere pagar así, cancélala desde la ficha.

| Motivo (lo que se lee en la lista)                              | Qué pasó                                                                                                                                                                                        | Qué hacer                                                                                                                  |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Cobro automático cancelado (`suscripcionCancelada`)             | Llegó un cargo de una suscripción ya cancelada en Corexa (la cancelación llegó tarde a Mercado Pago), o el gimnasio ya no ofrece la función                                                     | Devolver el dinero. Confirmar en Mercado Pago que la suscripción quedó cancelada                                           |
| Monto que no corresponde (`montoNoCorresponde`)                 | El monto no es lo que hoy se debe cobrar: por ejemplo un moroso con precio especial (debe el precio del plan), o una subida sin su aviso de 7 días                                              | Devolver y, si corresponde, cobrar lo correcto por el enlace normal                                                        |
| Cargo fuera de fecha (`fueraDeFecha`)                           | El cargo cayó **más de 3 días antes** del vencimiento (por ejemplo, un cobro duplicado de un periodo que ya se pagó)                                                                            | Devolver, salvo que el socio quisiera pagar por adelantado: ahí registrarlo a mano                                         |
| Ya cambió el vencimiento (`cambio`)                             | Alguien pagó ese periodo en recepción o por el enlace, cambió el plan o la membresía no está activa                                                                                             | Devolver el cargo (el periodo ya estaba pagado) o registrarlo a mano si el plan cambió y corresponde                       |
| Debe más de un periodo (`debeVarios`)                           | El socio debe más de un periodo: un solo cargo no lo deja al día                                                                                                                                | Cobrar la deuda por el enlace normal o en recepción, que cobra los meses atrasados en orden, y devolver el cargo o sumarlo |
| Mercado Pago cobró dos veces el mismo periodo (`cargoRepetido`) | El primer cargo ya quedó registrado y el vencimiento no se movió de nuevo. El número que se ve es el del cargo repetido                                                                         | Devolver ese cargo en Mercado Pago                                                                                         |
| Se devolvió el dinero en Mercado Pago (`devuelto`)              | Un cargo ya aplicado se devolvió                                                                                                                                                                | Anular el pago desde la ficha (admin) si corresponde, y marcar resuelto: Corexa no lo anula solo                           |
| El socio desconoció el pago ante su banco (`contracargo`)       | Un cargo ya aplicado fue desconocido por el socio; Mercado Pago puede retener el dinero                                                                                                         | Igual que la devolución                                                                                                    |
| Monto distinto, moneda distinta, otra cuenta, pago repetido     | Los motivos del cobro en línea normal (el cargo trae otro monto que el de la suscripción, no está en pesos chilenos, llegó a otra cuenta de Mercado Pago, o es un segundo pago del mismo cobro) | Los mismos pasos que en el [cobro en línea](#cobro-en-línea)                                                               |

Un cargo **rechazado** no deja nada en Corexa: Mercado Pago reintenta, y mientras tanto el socio pasa a vencido y a moroso como siempre, con los avisos de siempre. Si Mercado Pago da la suscripción por cancelada tras los reintentos, la ficha lo dice. A un socio con cobro automático activo no se le manda el aviso preventivo ("tu plan vence…"); el de vencido y el de moroso salen igual.

### Cambios de precio

- **Una baja rige de inmediato**: la suscripción baja a lo que Corexa cobraría hoy.
- **Una subida rige solo en los cargos que caen al menos 7 días después del correo de aviso**, contados desde el día en que el correo **realmente salió** (no desde que se anotó el cambio). Si el próximo cargo cae antes, ese cargo se hace con el monto anterior y se aplica normal; la subida rige desde el siguiente. El correo va al correo que el socio escribió al inscribirse, con el monto nuevo y la fecha desde la que rige; si no salió o el socio no dejó correo, **la subida no rige nunca**.
- **Un moroso pierde su precio especial** (debe el precio del plan), igual que en recepción. Mientras sea moroso, un cargo al precio especial queda **Por revisar** (monto que no corresponde). Al ponerse al día con el enlace normal pierde el especial, y eso cuenta como una subida con su aviso de 7 días.
- Cambiar el precio de un plan o el precio especial de un socio alinea sus suscripciones; el cambio llega a Mercado Pago desde la tarea si la llamada falla.

### Qué cancela el cobro automático (y qué no)

Mercado Pago **no deja mover la fecha** de un cobro ya creado, así que ciertos cambios cancelan la suscripción y el socio tiene que inscribirse de nuevo. Cancelan:

- **Congelar** la membresía. Al reactivarla, el socio recibe un correo para inscribirse de nuevo (solo si aceptó correo).
- **Cambiar el vencimiento**: anular un pago, cambiar el día de pago o cambiar la duración del plan. También manda el correo para reinscribirse.
- **Cambiar de plan** al socio, o editar el plan a uno sin meses o con otra duración.
- **Desactivar** al socio o **eliminar sus datos** (esto además borra el correo de la suscripción).
- Un precio menor a $950.
- El gimnasio **apaga** el interruptor Cobro automático (cancela el de todos los socios, también las inscripciones sin terminar) o apaga el cobro en línea. Con suscripciones activas, apagar el cobro en línea o **desconectar** la cuenta de Mercado Pago responde 409 ("Primero apaga el cobro automático…"): primero se apaga el automático.
- El gimnasio **pasa a un plan sin la función** (por ejemplo, el superadmin lo baja a Básico o anula el pago de su paso a Pro).
- Cancelarla a mano: el socio, el administrador o staff, o el socio desde Mercado Pago.

**No cancelan** y hay que saberlo:

- Un **pago en recepción** o por el enlace: el cargo igual llegará y quedará Por revisar.
- **Suspender o cancelar la suscripción de COREXA de un gimnasio** (Plataforma comercial), o **desactivarlo**. No se cancelan solos, y un gimnasio inactivo no corre la tarea, no recibe avisos y su página de pago dice "no disponible" (el socio no podría cancelar), así que **la API lo impide**: responde 409 mientras el gimnasio tenga cobros automáticos activos o pausados, inscripciones sin terminar que ya existen en Mercado Pago (el socio todavía podría autorizarlas), o cancelaciones decididas en Corexa que todavía no llegaron a Mercado Pago. Qué hacer: **antes de suspender o cancelar**, entra a **Editar suscripción** del gimnasio y pásalo a un plan sin la función (el diálogo muestra cuántos cobros se cancelan), espera a que las cancelaciones lleguen a Mercado Pago (la tarea lo hace cada hora) y vuelve a suspender o cancelar. Si el token del gimnasio ya no sirve (Mercado Pago rechazó la renovación) no hay cómo avisarle a Mercado Pago, y entonces solo se exige que no queden cobros activos. Si ya está **cancelado**, primero reactívalo (una suscripción cancelada no se puede editar), pásalo a Básico y vuelve a cancelarlo. Una suspendida sí se puede editar.
- **Restaurar a un socio** desde la papelera devuelve su correo, pero **no** su suscripción: tiene que inscribirse de nuevo.

### Operación

- **La tarea de recordatorios es la fuente de verdad, y solo corre con `CORREO_MODO=real`** (ver `render.yaml`): sin eso no se aplica ningún cargo ni se cancela nada en Mercado Pago por la vía de respaldo. En cada corrida (de 11:00 a 15:00 UTC, y a las 19:00 y 22:00 UTC; solo corre con `CORREO_MODO=real`, [Encender los avisos](#encender-los-avisos-en-render)), por cada gimnasio: consulta el estado de las inscripciones sin terminar y de las suscripciones vivas, busca sus cargos de los **últimos 10 días** (también los de las canceladas hace menos de 10 días y, desde el día en que se canceló, los de las que su cancelación aún no llegó a Mercado Pago) y los aplica (los pagos que ya quedaron anotados sin aplicar, por revisar, no se piden de nuevo a Mercado Pago; los aplicados sí, por si los devuelven), y reintenta los cambios y cancelaciones que quedaron "desalineados". Deja en el registro de la tarea, por gimnasio, `suscripciones_revisadas` con lo que tardó (`duracionMs`). El próximo cargo de una suscripción activa se actualiza con la fecha que dice Mercado Pago en cada lectura. Los correos al socio salen solo dentro de la ventana de 09:00 a 20:59 de Chile.
- **No configures avisos (webhooks) de suscripciones en el panel de Mercado Pago.** El aviso de una suscripción no se puede ligar a un gimnasio (la dirección de avisos de Corexa lleva el código de cada gimnasio y Corexa no la manda al crear las suscripciones), así que **no hay una dirección única para todos los gimnasios** y el tema "Planes y suscripciones" del panel no sirve. La tarea de cada hora es la fuente de verdad. Un cargo de las 12:00 de Chile se confirma en la corrida siguiente, **esa misma tarde** (16:00 o 19:00; en invierno, 15:00 o 18:00); uno posterior a la última corrida, a la mañana siguiente. Mientras tanto el socio puede verse vencido unas horas. Corexa nunca le cree a un aviso: todo lo vuelve a consultar con el token del gimnasio.
- **Publicar la API y el panel juntos.** La página del socio tiene un estado nuevo (`solo_cancelar`) que un panel viejo no conoce, y las migraciones `20261220000000` y `20261220000100` se aplican con la API. Una vez que haya suscripciones activas **no se puede volver a una API anterior**: Mercado Pago seguiría cobrando y Corexa no registraría los cargos.
- **Con el token de un gimnasio muerto** (Mercado Pago rechazó la renovación o la cuenta se desconectó), las cancelaciones quedan guardadas en Corexa y **esperan hasta que el gimnasio reconecte**; hasta entonces Mercado Pago puede seguir cobrando. La ficha y la página del socio lo dicen. Desconectar la cuenta responde 409 mientras haya inscripciones sin terminar o cancelaciones por enviar con un token que sirve; con el token inservible deja desconectar, y en Configuración aparece **Cancelar todos los cobros automáticos** si el interruptor ya no está a la vista.
- **Un plan comercial** al que se le quita la función mientras hay cobros vivos responde 409 (arriba): primero se cambia de plan a esos gimnasios.
- **Conectar otra cuenta de Mercado Pago** (distinta de la actual) responde 409 mientras haya cobros automáticos activos, inscripciones sin terminar o cancelaciones sin confirmar: solo la cuenta que los creó puede leerlos, cobrarlos y cancelarlos. Volver a conectar la **misma** cuenta sí se puede. Para cambiar de cuenta: apaga el cobro automático, espera a que las cancelaciones lleguen a Mercado Pago y conecta la otra.

### Antes de abrirlo a un gimnasio real

La función `cobro_automatico` **no se agrega al plan Pro de producción** hasta cerrar esto. El formato real de los cargos de Mercado Pago (el id del cargo, `transaction_amount` como texto, cómo se reintenta un rechazo) se escribió **desde su documentación, no desde un cargo real**, y es provisional: vive en `leerCargo` y `pagoDelCargo` (`apps/api/src/modules/cobro-en-linea/mercado-pago.ts`). La cuenta de prueba de la primera prueba ya no se puede abrir, así que **la prueba real pequeña** es la forma de confirmarlo:

1. Crea un plan comercial aparte (por ejemplo, "Pro prueba") con **Cobro en línea** y **Cobro automático**, y asígnalo **solo al gimnasio de prueba**.
2. En el gimnasio de prueba, con la conexión de Mercado Pago y el cobro en línea encendidos, enciende el interruptor **Cobro automático**. Crea un plan **mensual de $950** y un socio con tu correo, con vencimiento desde mañana.
3. Abre el enlace del socio e **inscribe tu propia tarjeta**. Comprueba **Cobro automático activado** y el próximo cargo en la ficha.
4. Deja pasar **dos cargos** (el plan es mensual: hay un mes entre uno y otro). En cada uno comprueba que el vencimiento avanzó **un** periodo, que el historial dice **Pago en línea · Mercado Pago** y que el próximo cargo avanzó.
5. **Devuelve uno en Mercado Pago** y comprueba que queda en **Por revisar** (devolución).
6. **Cancela** al final desde la página del socio y confirma en Mercado Pago que la suscripción quedó cancelada.

Anota lo que se vea y compáralo con lo supuesto: el id del cargo y el pago que lo respalda, el monto como texto, el tema del aviso, si un reintento reutiliza el cargo, cuántos reintentos hay, la comisión y si a quien paga le llega un correo de Mercado Pago cuando sube el monto. Los resultados van a la §8 del diseño. Si el formato real difiere, **el cargo queda Por revisar** (nunca se aplica mal) y el arreglo es chico: `leerCargo` o `pagoDelCargo`.

### Pendiente, en manos del usuario

- **Crear la aplicación de Mercado Pago a nombre de la SpA** ([Crear la aplicación](#crear-la-aplicación-en-mercado-pago)) y revisar en la documentación si el producto debe incluir **"Suscripciones"**. Hoy la aplicación está registrada como "Checkout Pro" y la suscripción sin plan funcionó con ella; **no la cambies** mientras tanto, porque el cobro en línea en producción depende de ella.
- **Revisión legal** del texto propuesto para los términos y el aviso de privacidad (§13 del diseño): sin aplicar. Si se aprueba, se copia a `apps/admin/src/legal/`, se sube `VERSION_TERMINOS` y todos los administradores vuelven a aceptar.
- Decidir, si se quiere, si un gimnasio que baja a Básico conserva los cobros que ya tiene (propuesta hecha el 2026-12-15, sin aprobar). Hoy se cancelan todos, y suspender o cancelar al gimnasio exige que ya no queden.

## Pagar COREXA en línea

El administrador de un gimnasio paga **su mensualidad de COREXA** con un botón de Mercado Pago, y el pago queda registrado sin que nadie lo confirme. Diseño: [2026-12-24-boton-pagar-corexa-design.md](docs/superpowers/specs/2026-12-24-boton-pagar-corexa-design.md).

**No confundir con el [cobro en línea](#cobro-en-línea) de los socios.** Allá el socio paga al gimnasio y el dinero llega a la cuenta de Mercado Pago **del gimnasio**. Aquí el gimnasio paga a COREXA y el dinero llega a la cuenta **de la plataforma**. Cada uno tiene su conexión, su interruptor, sus tablas (`cuenta_corexa` y `cobros_corexa`) y su dirección de avisos (`/v1/pago-corexa/avisos/<código>`).

**Está construido pero apagado y sin probar con dinero real.** No se enciende hasta cumplir [los requisitos](#antes-de-encenderlo).

### Cómo se conecta y se enciende

1. **Servidor:** usa las mismas [variables](#variables-en-render) que el cobro en línea (`PAGOS_MODO`, `MP_CLAVE_CIFRADO` y las de la aplicación de Mercado Pago), en la API y en la tarea, y la misma URL de redirección ya registrada (`/configuracion/cobro-en-linea/conectado`). La migración `20261224000000_pago_corexa` la aplica la API al arrancar.
2. **Superadmin:** en **Planes comerciales**, tarjeta **Pagos en línea de COREXA** → **Conectar con Mercado Pago**.
3. Encender el interruptor. Nace **apagado**, y conectar una cuenta distinta lo deja apagado otra vez.

Apagarlo quita el botón a todos; los pagos que venían en camino se siguen confirmando. Si Mercado Pago rechaza renovar el acceso, los pagos se apagan solos y la tarjeta pide conectar de nuevo.

### Qué ve el gimnasio

Solo el administrador, en **Mi suscripción** (el acceso de soporte no puede pagar). El botón **Pagar con Mercado Pago** cobra **un mes**: el monto y la fecha hasta la que cubre los calcula la API, con las mismas reglas de la transferencia. El enlace dura 60 minutos. "Ya transferí" sigue disponible. Bajo el botón se lee que se puede pagar con tarjeta de crédito, débito o prepago de cualquier banco, como invitado y sin cuenta de Mercado Pago; no se acepta efectivo.

No aparece si los pagos están apagados, si la suscripción está suspendida o cancelada, si no hay nada que cobrar, si hay una transferencia avisada o un pedido de Pro sin resolver, o si hay un pago **Por revisar que no llegó a registrarse** (ahí se lee "Recibimos tu pago y lo estamos revisando. No pagues de nuevo."). Una devolución, un contracargo o un segundo pago de un cobro ya registrado quedan Por revisar sin impedirle pagar.

### Cómo se confirma un pago

Por tres caminos, y en los tres el pago se **consulta** a Mercado Pago: cuando el administrador vuelve, por el aviso de Mercado Pago y por la [tarea de recordatorios](#tarea-de-recordatorios). Si al volver Mercado Pago dio un número de pago o dijo que se aprobó, el panel lo recuerda hasta 24 horas en ese navegador y no vuelve a ofrecer el botón al recargar; si no se pudo comprobar, lo dice y deja reintentar. Un aviso que llega con la cuenta conectada pero sin autorización se responde con 503, para que Mercado Pago lo repita. La tarea corre según su horario (en Render, cada hora entre las 11:00 y las 15:00 UTC), no las 24 horas. En cada pasada revisa, de todos los gimnasios (también los desactivados):

- todos los cobros abiertos, y marca **vencido** el que sigue sin pago 2 horas después de vencer;
- los rechazados, registrados y por revisar creados en las últimas 48 horas, para ver un segundo pago o una devolución cuyo aviso no llegó.

Un pago se registra con la **fecha en que se abrió el cobro**, para que cubra lo que se mostró aunque se apruebe otro día. En los historiales dice **Pagado en línea · Mercado Pago**.

### Qué hacer con un pago "Por revisar"

Aparecen en **Planes comerciales**, en la misma tarjeta, con gimnasio, monto, motivo y número de operación. **Nada se devuelve ni se anula solo.** Cuando hayas hecho lo que corresponde, **Marcar como resuelto** con una nota; si el motivo cambió mientras lo mirabas (llegó otro aviso), no se resuelve y la lista se vuelve a leer.

| Motivo                                                           | Qué pasó                                                                                                                                                 | Qué hacer                                                                                                         |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Ya cambió el vencimiento                                         | Entre abrir y confirmar cambió el monto o lo pagado (otro pago, otro precio, otro día de cobro), o la suscripción se suspendió o canceló. No se registró | Devolver el dinero, o [registrarlo a mano](#registrar-a-mano-un-pago-que-debe-contar) si debe contar              |
| Monto distinto, moneda distinta, otra cuenta                     | El pago no coincide con el cobro. No se registró                                                                                                         | Revisarlo en Mercado Pago; devolver, o registrar a mano lo que de verdad llegó                                    |
| Pago repetido (operación N)                                      | Un **segundo pago** aprobado del mismo cobro. N es el número del segundo; el "Número de operación" es el del primero                                     | Buscar la operación N en Mercado Pago y devolverla, o registrarla a mano como otro mes si el gimnasio lo prefiere |
| Devolución en Mercado Pago                                       | Un pago ya registrado se devolvió                                                                                                                        | Si no debe contar, anular el pago en la página del gimnasio (solo se anula el último)                             |
| Contracargo                                                      | El pago se desconoció ante el banco; Mercado Pago puede retener el dinero                                                                                | Igual que la devolución                                                                                           |
| Un mensaje, por ejemplo "La fecha del pago no puede ser futura." | El registro del pago rechazó el dato. No se registró                                                                                                     | Corregir la causa y registrarlo a mano, o devolver                                                                |

#### Registrar a mano un pago que debe contar

En la página del gimnasio, **Registrar pago**: 1 mes, el monto que llegó, la fecha del pago y el número de operación de Mercado Pago. Si la suscripción está cancelada, primero hay que reactivarla. Después, **Marcar como resuelto**. En el historial se verá como transferencia, no como pago en línea. Mientras el cobro siga por revisar sin pago registrado por él, el gimnasio no ve el botón: se libera al resolverlo.

### Desconectar o cambiar de cuenta

No se puede con pagos en curso ("Hay pagos en curso. Intenta de nuevo más tarde."), porque un pago solo se puede consultar con la cuenta donde se hizo. Cuentan los cobros abiertos y, por 2 horas después de vencer, los rechazados (su enlace se puede pagar con otra tarjeta). Un cobro abierto deja de contar cuando la tarea lo marca vencido, así que si la tarea no corre, sigue contando. Volver a conectar **la misma** cuenta siempre se puede.

Si Mercado Pago rechazó renovar el acceso, los cobros dejan de contar 2 horas después de vencer. Si el acceso se revoca antes de que toque renovarlo, Corexa todavía no lo sabe: hay que volver a conectar la misma cuenta. Un pago pendiente que se apruebe muy tarde en la cuenta anterior habría que buscarlo allá a mano.

Un gimnasio con cobros de COREXA no se puede eliminar.

### Volver a una versión anterior

Desde el **primer pago de COREXA en línea** la API ya no se puede volver a una versión anterior: ese pago no tiene una persona que lo haya registrado, y la versión anterior no sabe leerlo ni atender los avisos de Mercado Pago. Si algo falla, apagar el interruptor.

### Antes de encenderlo

1. Comprobar que la cuenta de la plataforma se puede conectar. Si esa misma cuenta está conectada a un gimnasio de prueba, comprobar que conectarla aquí no le corta la autorización allá.
2. Hacer un pago real propio con un gimnasio de prueba, pagado desde **otra** cuenta, y su devolución.
3. Revisar los requisitos tributarios y los documentos de estos pagos.
4. Revisar si los términos de uso deben mencionar esta forma de pago.

## Avisos de COREXA

Correos que COREXA manda sola: a cada gimnasio, antes de que venza **su mensualidad de COREXA**; y al superadmin, cuando algo falla o espera su respuesta. Diseño: [2026-12-24-avisos-de-corexa-design.md](docs/superpowers/specs/2026-12-24-avisos-de-corexa-design.md).

**No confundir con los [recordatorios](#recordatorios-y-mensajería)**, que van a los socios de cada gimnasio, ni con los [avisos al celular](#avisos-al-celular-etapa-2) de las solicitudes.

Se manejan en **Planes comerciales**, tarjeta **Avisos por correo**, sin variables de entorno. Son dos ajustes independientes: el **interruptor** de los correos a los gimnasios, que nace apagado, y el **correo para alertas** del superadmin, que parte vacío. La migración `20261224000100_avisos_corexa` la aplica la API al arrancar.

### Qué recibe el gimnasio

Con el interruptor encendido, cada administrador activo (nunca el acceso de soporte) recibe, entre las 09:00 y las 20:59 de Chile:

| Aviso            | Cuándo                                          | Si ese día no salió, se recupera hasta |
| ---------------- | ----------------------------------------------- | -------------------------------------- |
| Por vencer       | 5 días antes del vencimiento                    | El día anterior al vencimiento         |
| Vencimiento      | El día que vence, si sigue sin pagar            | 7 días después                         |
| Fin de la prueba | 3 días antes de que termine, si nunca ha pagado | El último día de la prueba             |

- **Una sola vez** por fecha y por administrador. Si se anula un pago y el vencimiento vuelve atrás, no se repite.
- **No sale** si el gimnasio está desactivado, suspendido o cancelado, si no hay nada que cobrar, o si hay una transferencia avisada, un pago de COREXA en línea abierto o por revisar, o un pedido de Pro sin resolver. Se revisa justo antes de enviar.
- El monto y la fecha son los de **Mi suscripción**. No lleva datos bancarios. El botón abre **Mi suscripción**; sin sesión, pide entrar y después lleva ahí.
- La página del gimnasio muestra el último que se envió.

Los manda la [tarea de recordatorios](#tarea-de-recordatorios), antes que los avisos a los socios. Cada uno queda en la tabla `avisos_corexa`, que el gimnasio no puede leer. Si falla, se intenta hasta 3 veces ese mismo día; si se agota el cupo de Resend, queda pendiente y sale en la siguiente ejecución con cupo.

### Qué recibe el superadmin

Todo llega al correo para alertas; sin esa dirección no sale nada. No depende del interruptor de los gimnasios y nunca lleva datos de socios.

| Asunto                                        | Cuándo                                                                           |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| `COREXA: 3 cosas que revisar`                 | En la mañana, con la tarea diaria: uno por día como máximo y solo si hay algo    |
| `COREXA está dando errores`                   | Con el primer error 500 de la API                                                |
| `COREXA: 37 errores más en la última hora`    | Al cumplirse la hora, solo si hubo más                                           |
| `La tarea diaria de COREXA no está corriendo` | Si en 26 horas no terminó ninguna ejecución de las 9:00 en adelante; uno por día |

El **resumen de la mañana** tiene dos partes:

- **Espera tu respuesta:** transferencias avisadas, pedidos de Pro y pagos de COREXA por revisar (también los de un gimnasio suspendido). Se repite cada día hasta que se resuelve.
- **Falló desde el último resumen:** errores de la tarea, recordatorios y avisos que no salieron, cupo de correos agotado, una ejecución que se cortó o una cuenta de Mercado Pago que perdió la autorización. Se cuenta una vez. Una falla de Mercado Pago que ya se arregló sola no se cuenta.

Los **correos de error** traen la ruta (sin códigos ni ids), el tipo de error y el **número de solicitud**: con él se busca el detalle en Render, `corexa-api` → Logs. El de la hora junta los iguales y muestra los 10 más repetidos. Si el primero no se pudo enviar, ese error va en el de la hora.

La alerta de la **tarea diaria** no cuenta las ejecuciones de antes de las 9:00 (una o dos por día, según el horario de Chile): solo revisan cobros, así que terminan bien aunque las que envían los avisos se estén cortando.

**Cuántos pueden ser.** En el peor día, con la API fallando sin parar, los de error son hasta 25 en 24 horas: uno al empezar y uno por hora. Usan el mismo cupo de Resend que los recordatorios a los socios.

### Antes de encenderlos

1. En Render, Integrations → Notifications, dejar **Only failure notifications**.
2. Guardar el correo para alertas y pulsar **Enviarme una muestra**: llegan un aviso de vencimiento y un resumen con datos inventados. Comprobar que no caigan en spam.
3. Mirar en **Gimnasios** quién vence dentro de 5 días, venció hace 7 o menos, o termina su prueba dentro de 3: a esos les llega en la próxima ejecución de la tarea, esa misma mañana o la siguiente.
4. Encender el interruptor y confirmar el primer aviso real con el gimnasio de prueba.

Encenderlo no envía nada en el momento. Apagarlo detiene los avisos a los gimnasios; las alertas siguen mientras haya un correo guardado.

### Lo que COREXA no puede avisar sola

- **Que la API esté caída o que el correo no funcione.** Eso lo avisa Render, con su propio correo. Si había algo que contar y el resumen no se pudo enviar, la tarea termina en falla a propósito, para que Render lo note.
- **Una falla que ocurra solo en el panel**, en el navegador o en su servidor.

Y puede llegar un correo de más: el conteo de errores vive en la memoria de la API y parte de cero si se reinicia; y si no se supo si el resumen salió (el proveedor no respondió o la tarea se cortó), la siguiente ejecución lo manda otra vez.

## WhatsApp manual

Para escribirle a un socio a mano, con o sin [WhatsApp automático](#whatsapp-automático). En la ficha (y en la lista de morosos) aparece **"Enviar por WhatsApp"** solo si el socio está activo, **vencido** o **moroso**, tiene celular y autorizó los avisos por WhatsApp. Abre `https://wa.me/<número>?text=<mensaje>` con un texto propio, el mismo para vencidos y morosos: pregunta si necesita ayuda para ponerse al día. No repite el del correo, porque es un refuerzo. Con el cobro en línea encendido agrega el enlace de pago. La persona lo revisa y lo envía: el sistema no envía ni registra nada.

## WhatsApp automático

Dos recordatorios por WhatsApp que refuerzan los correos, desde un número propio de cada gimnasio: uno el
día en que vence el plan y otro unos días después del primer correo de renovación pendiente. No repiten
el correo ni lo reemplazan: los [avisos del plan](#recordatorios-y-mensajería) y el comprobante salen
siempre por correo. Es parte del plan **Pro**. Diseño:
[2026-12-25-whatsapp-automatico-design.md](docs/superpowers/specs/2026-12-25-whatsapp-automatico-design.md)
y, para los dos recordatorios,
[2026-12-28-correo-principal-whatsapp-refuerzo-design.md](docs/superpowers/specs/2026-12-28-correo-principal-whatsapp-refuerzo-design.md).

**Está construido y apagado** (`WHATSAPP_MODO=apagado`): el panel no lo muestra y nada sale por
WhatsApp. Se probó solo con respuestas simuladas, nunca contra Meta. Lo que falta confirmar con Meta
está en la §13 del diseño.

### Cómo se usa

1. **Superadmin:** en **Planes comerciales**, marca **WhatsApp automático (plan Pro)** en el plan.
2. **Administrador del gimnasio:** en **Configuración → WhatsApp**, **Conectar WhatsApp**. Entra con su
   Facebook y elige un **número aparte, solo para avisos**: nadie lee lo que respondan ahí. El usuario
   de soporte no puede hacerlo.
3. **Tarjeta:** el gimnasio la agrega en Meta, que le cobra directo por cada mensaje entregado. COREXA
   no la ve.
4. **Mensajes:** COREXA crea 4 (cada recordatorio, con y sin el botón **Pagar**) y Meta los revisa, en
   hasta 24 horas. **Revisar mensajes** actualiza su estado y crea los que falten.
5. **Prueba:** **Enviarme una prueba** a un celular propio.
6. **Encender:** solo se puede con los 2 mensajes sin botón aprobados y la prueba entregada. Los del
   botón se usan si están aprobados. No se manda nada atrasado.

El socio recibe WhatsApp solo si lo aceptó y tiene celular. Con el cobro en línea encendido, el mensaje
trae el botón **Pagar**. Si responde **BAJA**, se le quita ese permiso y queda en la auditoría, aunque el gimnasio esté suspendido o haya cambiado de
número. Para volver a marcarlo, recepción confirma que el socio lo pidió. Rescate,
carnet y todo lo demás siguen a mano.

La ficha y Morosos dicen si el aviso llegó. En la página del gimnasio, el superadmin ve si está
conectado, encendido o con problemas, y el [resumen diario](#qué-recibe-el-superadmin) los repite cada
día hasta que se resuelvan.

### Qué pasa cuando algo falla

Los correos no cambian en ninguno de estos casos: van por su lado.

| Problema                                                  | Qué pasa con el recordatorio por WhatsApp                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| El socio no aceptó WhatsApp o no tiene celular            | No se crea                                                                                       |
| Meta no pudo entregarlo                                   | Queda fallido y no se repite                                                                     |
| Demasiados mensajes juntos                                | Queda pendiente para la próxima corrida, sin gastar un intento                                   |
| Tarjeta rechazada, clave vencida o cuenta restringida     | Espera, y el administrador recibe un correo con lo que debe hacer. Si pasa su turno, se descarta |
| Un mensaje pausado, rechazado o que Meta pasó a promoción | Ese recordatorio no sale; el otro sigue                                                          |
| Meta no respondió                                         | Queda en duda y no se repite, porque pudo haber llegado                                          |
| Más de 200 socios de un gimnasio en 24 horas              | Los demás esperan; si pasa su turno, se descartan                                                |

Si COREXA no puede anotar un aviso de Meta, responde 500 para que Meta lo repita y el error llega por
el correo de alertas de la API (`AvisoDeWhatsappSinAnotar`), no por el resumen diario.

### Variables

Van en `corexa-api` **y** en la tarea `corexa-recordatorios`, con los mismos valores. Render no las
comparte entre servicios.

| Variable                 | Qué es                                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| `WHATSAPP_MODO`          | `apagado` o `real`, en [render.yaml](render.yaml). En producción, `fake` no arranca                   |
| `WHATSAPP_API_VERSION`   | Versión de la API de Meta, con la forma `v23.0`                                                       |
| `META_APP_ID`            | Identificador de la aplicación de Meta                                                                |
| `META_APP_SECRET`        | Clave de la aplicación. Secreto                                                                       |
| `WHATSAPP_AVISOS_CLAVE`  | Texto al azar que también se escribe en Meta al configurar la dirección de los avisos. Secreto        |
| `WHATSAPP_CLAVE_CIFRADO` | Cifra la clave y el PIN de cada gimnasio. Secreto, distinto de `MP_CLAVE_CIFRADO`                     |
| `CONECTAR_URL`           | Página que abre la ventana de Meta. Por defecto `https://conectar.corexa.cl`: no hace falta definirla |

- `WHATSAPP_AVISOS_CLAVE` y `WHATSAPP_CLAVE_CIFRADO` se generan, cada una por separado, con
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
- **Guarda `WHATSAPP_CLAVE_CIFRADO` en un lugar privado y no la cambies:** con otra no se pueden leer
  las conexiones ni el PIN de cada número, y Meta pide ese PIN para volver a conectarlo.
- Las claves nunca van al repositorio, a un chat ni a un log.

En tu computador se usa `WHATSAPP_MODO=fake`: no se llama a Meta. Para probar la conexión hacen falta
además `WHATSAPP_CLAVE_CIFRADO` y las de la aplicación, con valores inventados.

### Trámite en Meta

COREXA necesita que Meta la reconozca como _Tech Provider_. Los menús pueden cambiar de nombre.

1. **Empresa:** Meta la verifica con documentos. El nombre legal debe ser igual en Meta y en ellos.
2. **Páginas públicas:** la aplicación pide enlaces abiertos a la política de privacidad, los términos y
   cómo pedir que se eliminen los datos. Están en corexa.cl ([las páginas legales del sitio](#sitio-corexacl-página-de-presentación)).
3. **Aplicación:** en `developers.facebook.com`, con el caso de uso **Connect with customers through
   WhatsApp**, dentro de la cuenta de la empresa. En **Customize**, elige **Tech Provider onboarding** y
   sigue ahí la verificación de la empresa.
4. **App Review:** pide solo `whatsapp_business_messaging` y `whatsapp_business_management`, con acceso
   avanzado. Cada permiso lleva una descripción y su propio video: un mensaje enviado y recibido, y la
   creación de un mensaje. Usa solo datos inventados.
5. **Facebook Login for Business → Settings:** activa **Login with the JavaScript SDK** y agrega
   `https://conectar.corexa.cl` en **Allowed domains** y en **Valid OAuth redirect URIs**.
6. **Facebook Login for Business → Configurations:** crea una de tipo _WhatsApp Embedded Signup_ y anota
   su identificador. Si se puede elegir cuánto dura la clave, elige que no venza: con una de 60 días,
   cada gimnasio tendría que volver a conectarse.

### Publicar `conectar.corexa.cl`

Es una página aparte y sin datos de nadie ([apps/conectar](apps/conectar)), porque la ventana de Meta
exige un programa de Facebook que no debe tener a su alcance la sesión del panel. No se despliega con el
push a `main`. Se publica así (Worker `corexa-conectar`), con los valores reales:

```bash
META_APP_ID=000000000000000 META_CONFIG_ID=000000000000000 WHATSAPP_API_VERSION=v23.0 \
  pnpm --filter @corexa/conectar publicar
```

Esos tres valores no son secretos y quedan a la vista en la página. `META_APP_SECRET` nunca va ahí.

### Encenderlo

En este orden:

1. Termina el [trámite en Meta](#trámite-en-meta) y publica `conectar.corexa.cl`.
2. En Render, carga las variables en **los dos** servicios. Si falta una con `WHATSAPP_MODO=real`, el
   servicio no arranca, y **sin la tarea tampoco salen los avisos por correo**.
3. En [render.yaml](render.yaml), cambia `WHATSAPP_MODO` a `real` en **los dos** bloques, con un PR.
   Cambiarlo solo en el panel de Render no sirve: la próxima sincronización lo devuelve.
4. Con la API ya desplegada, en Meta → **WhatsApp → Configuration**, pon
   `https://api.corexa.cl/v1/whatsapp/avisos` y la misma `WHATSAPP_AVISOS_CLAVE`, y suscribe `messages`,
   `message_template_status_update`, `template_category_update` y `account_update`. Antes de este punto
   esa dirección no existe.
5. Marca la función en un plan comercial que tenga **solo el gimnasio de prueba**.

Nada se envía hasta que ese gimnasio conecte su número y lo encienda.

### Probar antes de un gimnasio real

Con el gimnasio de prueba, un número propio que no use WhatsApp y socios ficticios con tu celular:

- [ ] Conectar el número y agregar la tarjeta en Meta.
- [ ] Ver aprobados los mensajes y recibir la prueba.
- [ ] Recibir los dos recordatorios y tocar **Pagar**.
- [ ] Ver "entregado" en la ficha.
- [ ] Responder **BAJA** y comprobar que no llegan más.
- [ ] Desconectar y volver a conectar el mismo número.
- [ ] Conectar desde un iPhone (Safari).

Antes de abrirlo a un gimnasio real falta también la revisión legal: cómo darse de baja y qué hace
COREXA con los mensajes que llegan (§9 del diseño). También hay que cambiar antes la frase del §7 de los
términos que dice que el aviso pasa a correo si no se puede por WhatsApp: ya no es así.

### Cómo apagarlo

- **Un gimnasio:** Configuración → WhatsApp → apagar el interruptor. Los correos siguen igual.
- **Desconectar:** borra la clave. El PIN del número se conserva cifrado, para poder reconectarlo. Si el
  gimnasio corta desde Meta, pasa lo mismo y el administrador recibe un correo.
- **Pasar a Básico:** deja de enviar por WhatsApp sin borrar la conexión.
- **Volver a una versión anterior del panel:** quita antes la función de los planes comerciales; ese panel
  no la conoce y fallaría al mostrarlos.
- **Todo (emergencia):** `WHATSAPP_MODO=apagado` en los dos bloques de [render.yaml](render.yaml), con
  PR. Los correos siguen igual. Mientras tanto COREXA no recibe entregas ni **BAJA**.

## Morosos y configuración

**Morosos** (admin y staff) muestra los socios **activos** que pasaron los días de gracia, los más atrasados primero, 50 por página: teléfono, correo (si tiene), plan, vencimiento, días de atraso, cuántos meses debe y cuánto es en total (planes por meses; a precio del plan, sin precio especial), el último aviso automático (fecha, tipo, canal y estado, de cualquier tipo; si no salió, el motivo: "sin correo registrado", "no aceptó recibir correos", etc.), **Registrar pago** y el botón de WhatsApp manual.

**Configuración** (admin y staff) edita los **días de aviso** (1 a 15) y los **días de gracia** (0 a 30), con auditoría. El cambio vale de inmediato para los estados de cobranza (dashboard, socios y morosos) y para los avisos que genere la tarea desde entonces. Se guarda con una función de la base (`SECURITY DEFINER`) que solo toca esos dos datos del gimnasio de la sesión: la aplicación no tiene permiso para actualizar esas columnas directamente.

**Logo del gimnasio** (admin y staff, en la misma pantalla) es el ícono de [Mi carnet](#mi-carnet) y va arriba del carnet. Se elige un PNG o JPG de hasta 10 MB, el color de fondo y el tamaño, y se ve cómo queda en iPhone y en Android; eso es exactamente lo que se guarda. La imagen original no sale del navegador: se envían dos PNG cuadrados. El de 192 píxeles es el del iPhone y el del carnet. El de 512 es solo para Android, que lo recorta en círculo: el panel busca la parte visible del logo, la centra y la agranda hasta llenar el 61 % central, lo único que Android garantiza mostrar. La API revisa que sean de verdad dos PNG de esos tamaños, les quita lo que no dibuja (textos, fecha, ubicación) y los guarda en `logos_gimnasio`, con RLS. "Quitar logo" vuelve al ícono de COREXA. La auditoría anota quién lo cambió, nunca la imagen.

## Reportes

La página **Reportes** muestra un mes completo: lo cobrado comparado con el mes anterior y con los últimos seis, pagos, socios nuevos, lo cobrado por plan y por medio de pago, y a qué hora y qué días vienen los socios. Aparte, con la fecha de hoy, cuánto se debe, los socios activos, los morosos y los que dejaron de venir.

- El mes se cambia con las flechas, con la lista o tocando una barra del gráfico. Va en la dirección (`/reportes?mes=2026-11`), así que se puede recargar o volver atrás. Se ofrecen 24 meses.
- Usa los mismos datos que el Excel (`datosDelInforme`), por eso siempre coinciden. La ruta es `GET /v1/reportes/mes?mes=AAAA-MM`, con el permiso `reportes.ver`: entrega solo totales, sin datos de personas, y no queda en la bitácora.
- "Ingresos por plan" usa el plan que cada socio tenía al entrar (ver [Asistencia por plan](#asistencia-por-plan)); "Cobrado por plan", el que tiene hoy.
- Si el gimnasio no registra ingresos, lo de asistencia no aparece.
- "Dejaron de venir" cuenta 15 días o más, igual que el Excel. La lista de Rescate parte en 7 días, así que su cantidad puede ser otra.

Diseño: [docs/superpowers/specs/2026-12-29-dashboard-reportes-design.md](docs/superpowers/specs/2026-12-29-dashboard-reportes-design.md).

### Descargas en Excel

Todas piden el permiso `reportes.ver` (administrador y staff; el entrenador no), traen solo los datos del gimnasio y quedan en la bitácora con cantidades, nunca con datos de socios.

| Dónde                        | Qué trae                                                                                     | Ruta                                               |
| ---------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Reportes → Descargar informe | Resumen con gráficos, pagos, quién debe, vencimientos cambiados y asistencia del mes elegido | `GET /v1/exportaciones/informe?mes=AAAA-MM`        |
| Socios → Descargar Excel     | Todos los socios y todos los pagos                                                           | `GET /v1/exportaciones/socios`                     |
| Asistencia → Reportes        | Los ingresos de un rango de fechas                                                           | `GET /v1/exportaciones/asistencia?desde=…&hasta=…` |

El informe del mes tiene cinco hojas: **Resumen**, **Pagos**, **Por cobrar**, **Vencimientos cambiados** (lo que se dejó de cobrar o se corrigió sin un pago, con su motivo y quién lo aprobó) y **Asistencia** (solo si el gimnasio registra ingresos). Diseño: [docs/superpowers/specs/2026-12-29-informe-del-mes-design.md](docs/superpowers/specs/2026-12-29-informe-del-mes-design.md).

- **El mes en curso** llega hasta hoy y se compara con los mismos días del mes anterior. Un mes cerrado se compara con el anterior completo.
- **Socios activos, morosos y deuda son siempre los de hoy**, aunque se elija un mes pasado: COREXA no guarda cómo estaban antes. El Excel lo dice en su primera hoja.
- **Lo cobrado por plan** usa el plan que el socio tiene hoy, porque los pagos no guardan el plan. **La asistencia por plan**, en cambio, usa el que tenía al entrar.
- **Un pago anulado** aparece tachado, con su valor en "Monto anulado": la columna "Monto" siempre suma lo cobrado.
- El informe no trae RUT, correo ni fecha de nacimiento, pero sí nombres, teléfonos y deudas: es un archivo con datos personales, y quien lo descarga responde por él.
- Los gráficos son de Excel (se pueden editar y copiar a una presentación). Los escribe `apps/api/src/modules/exportaciones/graficos.ts` sobre `write-excel-file`; si se actualiza esa librería, hay que abrir un informe en Excel y revisar que no pida reparar el archivo.

## Recuperación de contraseña

1. En el login, **Olvidé mi contraseña** pide el correo. La respuesta es siempre "Si el correo está registrado, te enviamos un enlace", exista o no la cuenta. Hasta 3 solicitudes por hora por IP y por correo.
2. Llega un enlace `APP_URL/restablecer#token=…`, que vence en 30 minutos y sirve una sola vez. La base guarda solo el SHA-256 del token, y el token viaja en el fragmento de la dirección, que no llega a los servidores.
3. Al cambiar la contraseña se cierran todas las sesiones de la cuenta.

Un enlace deja de servir si se pide otro, o si cambian la contraseña, el correo o el estado de la cuenta o de su gimnasio.

**En local** el correo es simulado (`CORREO_MODO=fake`): no se envía nada y el enlace no se puede leer, porque tampoco se registra en los logs. El recorrido completo se prueba en [apps/admin/e2e/sprint-3.spec.ts](apps/admin/e2e/sprint-3.spec.ts), que crea el enlace directamente en `corexa_test`. Para recibir el correo de verdad hace falta Resend (abajo).

## Recordatorios y mensajería

Cada aviso tiene un canal fijo. Si falla o el socio no lo autorizó, no se manda por el otro.

| Aviso                | Canal    | Cuándo                                                       | Límite                                    |
| -------------------- | -------- | ------------------------------------------------------------ | ----------------------------------------- |
| `preventivo`         | Correo   | Primer día "por vencer"                                      | Uno por ciclo                             |
| `vencido`            | Correo   | Día siguiente al vencimiento (se recupera durante la gracia) | Uno por ciclo                             |
| `moroso`             | Correo   | Primer día moroso (ver la espera) y luego cada 7 días        | 3 por ciclo que hayan podido llegar       |
| `pago_recibido`      | Correo   | Al registrar un pago (no depende de la tarea diaria)         | Uno por pago; si falla, el pago no cambia |
| `refuerzo_vence_hoy` | WhatsApp | El día en que vence                                          | Uno por ciclo                             |
| `refuerzo_pendiente` | WhatsApp | Entre el primer y el segundo correo de `moroso`              | Uno por ciclo                             |

- **Por correo**, solo a quien lo autorizó; si no, el aviso queda `omitido` con el motivo.
- **Por WhatsApp**, solo si el gimnasio tiene [WhatsApp automático](#whatsapp-automático) encendido, el mensaje está aprobado y el socio lo aceptó. Si no, el recordatorio ni se crea. A quien tiene el cobro automático activo no se le manda el `preventivo` ni el `refuerzo_vence_hoy`.
- **Nunca salen dos avisos el mismo día**, salvo el comprobante de un pago. Primero va el correo.

**Espera entre avisos de deuda.** Entre dos avisos de deuda (`vencido`, `moroso` y `refuerzo_pendiente`), por correo o por WhatsApp, pasan al menos 3 días de calendario y no salen más de 2 en 7 días: la Ley 21.320 permite hasta dos gestiones de cobranza por semana, separadas por dos días (`respetaSeparacion`). Cuenta también lo que el socio recibió por un vencimiento anterior (por ejemplo, si paga solo una parte y sigue debiendo), y tampoco así salen dos avisos el mismo día. El de `vencido` del vencimiento actual cuenta aunque no haya salido. No cuentan los WhatsApp que recepción envía a mano: el sistema no los registra.

| Días de gracia | Correos de deuda, en días desde el vencimiento | WhatsApp de deuda |
| -------------- | ---------------------------------------------- | ----------------- |
| 0 a 3          | +1, +4, +11, +18                               | +8                |
| 4              | +1, +5, +12, +19                               | +8                |
| 5              | +1, +6, +13, +20                               | +9                |
| 6 o más (g)    | +1, g+1, g+8, g+15                             | g+4               |

La regla se revisa al crear el aviso y otra vez justo antes de enviarlo. Un correo que todavía no puede salir espera su día sin gastar un intento; un WhatsApp que perdió su turno se descarta.

- **Un correo que se acepta después.** Un aviso omitido por "sin canal autorizado" cuenta para la espera de 7 días entre avisos de morosidad. Para no hacer esperar una semana por un permiso que se dio hoy, cuando el socio **acepta el correo que antes no aceptaba** (al editar su ficha o al aprobar sus datos), su último aviso omitido por ese motivo, del ciclo vigente, vuelve a quedar `pendiente` y sale en la próxima corrida en que corresponda (en verano, entre las 09:00 y las 12:00, a las 16:00 o a las 19:00 de Chile; lo editado después queda para el día siguiente). Se repone **uno solo** por membresía, para no mandar dos avisos de morosidad el mismo día; no se reponen los avisos de pago recibido ni los omitidos por otro motivo; y antes de enviar se vuelve a revisar que el aviso siga correspondiendo. La auditoría de la edición anota `avisosRepuestos`. Aceptar WhatsApp no repone nada.
- **Importar sin consentimiento.** Con la celda "Acepta correo" vacía el socio queda sin autorizar el correo y no recibe avisos por ese canal, aunque tenga correo. Si el gimnasio ya les pidió permiso, la columna se completa con "Sí" al importar o se marca después en la ficha.
- **Resultado incierto** (el proveedor no respondió, error 5xx o envío abandonado): el aviso pudo haber llegado, así que cuenta dentro de los 3 de moroso y para la espera, desde el día en que se intentó.
- **Reintentos:** hasta 3 intentos en el día: el segundo una hora después y el tercero, en las corridas de la tarde. Por WhatsApp solo se reintenta cuando Meta dice que hay demasiados mensajes juntos, y eso no gasta un intento.

### Dejar de recibir correos

Los correos que dependen del permiso del socio (avisos del plan, comprobante, bienvenida, QR o carnet e invitaciones al cobro automático) terminan con **No quiero recibir estos avisos**.

- **El enlace** abre `/avisos-correo/<código>`: el nombre del gimnasio y el botón **No recibir más avisos**, sin ningún dato del socio. **Abrirlo no da de baja a nadie**, porque los antivirus y algunos programas de correo abren los enlaces solos.
- **El botón propio de Gmail** y otros programas (`List-Unsubscribe` de un clic) da la baja sin abrir la página. Solo va si `API_URL` usa https, así que en desarrollo no aparece.
- **Qué detiene:** todos esos correos. No detiene el aviso de que cambia el monto del cobro automático, que se le debe a quien se inscribió, ni WhatsApp, que se detiene respondiendo BAJA.
- **En la ficha** se lee "Pidió no recibir correos el…" y queda en la auditoría (`SOCIO_BAJA_CORREO`). Recepción lo anota quitando la marca de "Acepta avisos por correo"; para volver a ponerla, COREXA pide confirmar que el socio lo pidió.
- **A quien ya había retirado su permiso** en recepción se le anotó la baja al publicar esta función.
- **Seguridad:** el código es propio de cada socio, distinto al del QR, al del carnet y al de pago, y no va en los registros ni en la auditoría. Un código que no existe responde igual en la baja.

### Modos por canal

| Variable        | Valores                        | Si no se define o queda vacía                         |
| --------------- | ------------------------------ | ----------------------------------------------------- |
| `CORREO_MODO`   | `fake`, `real`                 | `fake`                                                |
| `WHATSAPP_MODO` | `fake`, `real`, `apagado`      | `fake`; con `NODE_ENV=production`, `apagado`          |
| `PUSH_MODO`     | `fake`, `real`, `apagado`      | `fake`; con `NODE_ENV=production`, `apagado`          |
| `CORREO_SOLO_A` | Direcciones separadas por coma | **Sin protección:** sale correo a cualquier dirección |

- `fake` no envía nada ni pide credenciales. **Los avisos quedan registrados como enviados** y gastan los límites del ciclo, aunque nadie los reciba.
- `real` exige todas las variables de su canal o la API no arranca. En tests nunca se acepta.
- `apagado` (WhatsApp): no se crean recordatorios por WhatsApp. Los correos salen igual.
- WhatsApp necesita además que el gimnasio lo tenga en su plan, conectado y encendido ([WhatsApp automático](#whatsapp-automático)), también en modo `fake`.
- `CORREO_SOLO_A`: si está definida, solo salen correos a esas direcciones (tampoco el de recuperación a otras). Los avisos a las demás quedan omitidos ("fuera de la lista de prueba"). **Si está vacía no protege nada.**

La API avisa en el log al arrancar si en producción `CORREO_MODO` es `fake`, o es `real` sin `CORREO_SOLO_A`.

### Tarea de recordatorios

```bash
pnpm --filter @corexa/api job:recordatorios   # local, con las variables de .env
cd apps/api && node --env-file=../../.env dist/jobs/recordatorios.js   # compilada, tras pnpm build
```

Se ejecuta una vez y termina (código 1 si hubo fallas internas, o si no pudo enviar el resumen al superadmin). Solo envía entre las **09:00 y las 20:59 de Chile**; fuera de esa ventana registra la ejecución y no envía. Repetirla el mismo día no envía nada nuevo y dos a la vez no duplican. Cada ejecución queda en `ejecuciones_job` y el log es una línea JSON por evento, sin datos personales. Antes de correrla contra una base con datos, revisa que los modos de `.env` sean los que quieres (el primer evento, `job_iniciado`, los muestra).

Dentro de la ventana hace, en orden: los avisos a los gimnasios por su mensualidad de COREXA, los recordatorios a los socios y, una vez al día, el resumen para el superadmin (el primero y el último, en [Avisos de COREXA](#avisos-de-corexa)).

**En producción** es el Cron Job `corexa-recordatorios` de [render.yaml](render.yaml), encendido como dice [Encender los avisos en Render](#encender-los-avisos-en-render). Para crearla en otro ambiente, un Cron Job en Render con:

- Mismo repositorio, región y `buildCommand` que `corexa-api`.
- Horario: `0 11-15,19,22 * * *` (cada hora de 11:00 a 15:00 UTC, que cubre el horario de verano y el de invierno de Chile, y dos corridas en la tarde: 16:00 y 19:00 en verano, 15:00 y 18:00 en invierno).
- Comando: `cd apps/api && NODE_ENV=production node dist/jobs/recordatorios.js`. `NODE_ENV` va en el comando para que la instalación conserve las dependencias de desarrollo que usa el build.
- Las mismas variables que `corexa-api`, con los mismos valores: `DATABASE_MIGRATION_URL`, `DATABASE_APP_PASSWORD`, `JWT_ACCESS_SECRET`, `CORS_ORIGINS`, `APP_URL`, `CORREO_MODO`, `CORREO_REMITENTE`, `RESEND_API_KEY` y `WHATSAPP_MODO` (y las de [WhatsApp automático](#variables) para encenderlo). Las que generó Render se copian del servicio, no se generan de nuevo.
- La tarea no prepara roles ni migra: la API debe haber arrancado antes con la misma versión.

### Encender los avisos en Render

Los servicios ya están en plan de pago. El Cron Job `corexa-recordatorios` está definido en
[render.yaml](render.yaml) y se cobra aparte. **Encenderlo escribe a socios de verdad**, así que se
hace en este orden:

1. **Acordarlo con el dueño del gimnasio.** El primer día salen los avisos que correspondan a todos
   los socios que autorizaron correo (por vencer, vencidos y morosos). Los que ya vencieron hace mucho
   solo reciben el aviso de morosidad.
2. **Copiar a mano al Cron Job** `CORREO_MODO` y `RESEND_API_KEY` desde `corexa-api` (Render no
   comparte variables entre servicios). El job no corre mientras `CORREO_MODO` no sea `real`: en
   modo `fake` registraría los avisos como enviados **sin enviarlos** y gastaría los límites del
   ciclo. `CORREO_SOLO_A` se deja **sin definir** en el job (ver el aviso más abajo).
3. **Probar la conexión fuera de la ventana de envío**, después de las 21:00 de Chile: en Render →
   `corexa-recordatorios` → "Trigger run". Fuera de la ventana el job no genera ni envía nada: solo
   registra `ventana_cerrada` y termina. Sirve para comprobar que compila, que lee su configuración
   y que llega a la base. Los registros deben mostrar `job_iniciado` y `terminado` sin errores.
4. **Dejar que corra solo.** La primera ejecución dentro de la ventana (a partir de las 09:00 de
   Chile) envía los avisos de ese día. Revisar sus registros y la lista de envíos de Resend.

**No ensayar con socios reales usando `CORREO_SOLO_A`.** Con esa variable, el aviso de cada socio que
no esté en la lista se marca `omitido` ("fuera de la lista de prueba"). El aviso por vencer y el de
vencido son uno por ciclo y **no se vuelven a crear**, así que esos socios no los recibirían (los de
morosidad sí, siete días después). Para ensayar el envío de verdad, usar un gimnasio de prueba.

Las claves nunca van al repositorio, a un chat ni a un log. Si se agota el cupo diario de Resend, la
tarea se detiene y los pendientes salen en la siguiente ejecución con cupo.

### Configurar Resend (correo)

1. En [Resend](https://resend.com), verificar el dominio del remitente (`devquad.cl` ya está verificado) y crear una clave de API solo de envío.
2. En Render → `corexa-api` → Environment: `RESEND_API_KEY` (la clave), `CORREO_SOLO_A` (tu correo, mientras sea una demo) y `CORREO_MODO=real`. `APP_URL` y `CORREO_REMITENTE` vienen de [render.yaml](render.yaml). Como el Blueprint ya existe, Render no pide las variables `sync: false`: se agregan a mano.
3. Guardar, esperar el despliegue y pedir un enlace de recuperación con una cuenta cuyo correo esté en `CORREO_SOLO_A`.

La clave nunca va al repositorio, a un chat ni a un log.

## Diseño de los correos

Los correos salen con diseño (`apps/api/src/modules/mensajeria/diseno.ts`, aprobado en
`docs/superpowers/specs/2026-11-29-correos-diseno.md`): carnet al socio, comprobante del pago,
fecha destacada en los avisos. Los que dependen del permiso del socio llevan al pie el enlace para
[dejar de recibirlos](#dejar-de-recibir-correos). El administrador nuevo **no recibe la contraseña**: recibe un
botón de un solo uso que dura 72 horas; la contraseña temporal la ve el superadmin como respaldo.

## Planes por días o por meses

Un plan dura **días** (por ejemplo, un pase diario) o **meses** (mensual 1, trimestral 3, anual 12).
Los de meses vencen el mismo día de cada mes; si el mes no lo tiene, su último día, y al siguiente
vuelven a su día. Pagando atrasado se conserva el día: vence en la próxima fecha con ese día.

### Meses atrasados: se cobran, en orden

Cambio del 2026-12-04 (diseño en `docs/superpowers/specs/2026-12-04-cuotas-atrasadas.md`), pedido por
el dueño de Cosmos: un socio que debe 3 meses sigue viniendo y **se le cobran los 3**, completos y
siempre en orden (no se perdona ni se salta un mes).

- No hay tabla de cuotas: lo que debe se calcula del vencimiento. Cada periodo que ya empezó sin
  pagarse es una cuota ("Debe 3 meses: $75.000"). El día del vencimiento todavía no debe nada.
- Cada pago suma **uno o más meses al vencimiento actual**, no a la fecha del pago. En la ficha, el
  selector "Meses que paga" parte con todo lo atrasado; si paga menos queda atrasado por el resto. No
  se pueden pagar más meses de los que debe (o uno, si está al día).
- El **precio especial** se pierde al ser moroso: se le cobra el precio del plan. Al registrar su pago
  se quita el precio especial (queda en la auditoría) y solo el administrador puede volver a asignarlo.
  Un socio vencido (dentro de los días de gracia) lo conserva. Anular un pago no lo devuelve.
- Los planes **por días** no acumulan: siguen con "Renovación pendiente" y un solo periodo.
- El monto del pago sigue siendo editable (descuentos); la API solo exige el número de meses.
- Un panel abierto desde antes de publicar este cambio recibe un 409 al pagar un plan por meses y
  pide recargar: no cobra un vencimiento equivocado.

Un plan puede tener **máximo de visitas por semana** (de lunes a domingo). No bloquea ni avisa:
Asistencia → Reportes → "Excedieron su plan".

### Eliminar un plan

Pedido del 2026-12-09 (diseño en `docs/superpowers/specs/2026-12-09-eliminar-planes-design.md`):
administrador y staff pueden **eliminar** un plan desde Planes → Editar → "Eliminar plan" (con
confirmación, no se puede deshacer). El entrenador no.

- **Solo si el plan nunca tuvo una membresía ni un ingreso registrado:** borrarlo dejaría roto el
  historial de pagos o de asistencia. Si ya se usó, la API responde 409 ("Este plan ya tuvo socios…") y
  lo que corresponde es **desactivarlo**.
- Para dejar de usar un plan, primero se pasa a sus socios a otro con "Cambiar plan" (la membresía
  conserva su historial y apunta al plan nuevo). Después el plan viejo se desactiva; si nadie llegó a
  entrar con él, también se puede eliminar.
- La aplicación sigue sin permiso de DELETE: el único borrado es la función
  `eliminar_plan_sin_membresias()` (migración `20261217000000`), y la propia llave foránea decide si el
  plan se usó. Queda en la auditoría como `plan.eliminar` (nombre y precio).
- Los planes **desactivados** aparecen en una sección plegable "Desactivados" al final de Planes.
- Una solicitud pendiente del entrenador para editar un plan que se eliminó se cierra como "no aplicable".

## Cambiar el plan de un socio

En la ficha, **Cambiar plan** (administrador y staff; el entrenador no, porque corregir una membresía
sin pagos puede borrar deuda) permite cambiar el plan y el **inicio del periodo pagado**. Antes de
guardar se ve cómo quedará. "Con pagos" es tener al menos un pago sin anular.

| Situación          | Plan                                  | Fecha de inicio               | Vencimiento                                                            |
| ------------------ | ------------------------------------- | ----------------------------- | ---------------------------------------------------------------------- |
| Sin pagos          | se cambia                             | se corrige                    | inicio más un periodo; se mueve solo si cambia el inicio o la duración |
| Con pagos, al día  | se cambia; rige desde el próximo pago | se corrige (solo informativa) | no se mueve                                                            |
| Con pagos, vencido | primero se paga lo atrasado           | se corrige                    | no se mueve                                                            |
| Congelado          | primero reactivar                     | primero reactivar             | no se mueve                                                            |

- **El precio especial no se borra al cambiar de plan.** Si el plan nuevo dura lo mismo, queda igual; si
  dura distinto, hay que confirmar el monto o escribir otro (para quitarlo está **Quitar**, en la
  ficha). Una solicitud de precio especial pedida para el plan anterior queda "Ya no se pudo aplicar".
- La fecha de inicio no puede quedar después del vencimiento.
- Los pagos no se tocan. Queda auditado (`membresia.editar`) con el antes y el después.
- Un cobro que quedó abierto en otra pantalla con el plan anterior no se registra: la API responde 409
  y el panel muestra los datos nuevos.
- Un socio importado con plan no tiene pagos en Corexa: se puede corregir aunque venga vencido.

## No cobrar meses y cambiar el vencimiento

Pedido por el dueño de Cosmos el 2026-12-30: una socia avisó que en diciembre no vendría y quedó morosa.
Diseño: [docs/superpowers/specs/2026-12-30-congelar-morosos-y-vencimiento-design.md](docs/superpowers/specs/2026-12-30-congelar-morosos-y-vencimiento-design.md).

Lo decide **solo un administrador** (permiso `membresias.ajustar_vencimiento`). El staff y el entrenador
ven los mismos botones, pero dicen **Pedir…**: llega a Solicitudes y no cambia nada hasta que un
administrador lo apruebe.

| En la ficha                                   | Qué hace                                                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Congelar membresía → no cobrar meses          | Elige los meses que no vino, desde el más antiguo. El vencimiento avanza esos meses y conserva su día de pago |
| Congelar membresía → dejarla congelada desde… | Congela con una fecha pasada: sale de Morosos. Al reactivar, el vencimiento corre los días congelados         |
| Cambiar vencimiento                           | Pone otra fecha, hacia adelante o hacia atrás, hasta 12 meses desde hoy y nunca antes del inicio del plan     |

- **No se crea ni se toca ningún pago:** lo cobrado del mes no cambia. El precio especial se conserva.
- En un plan **por días** no hay meses: se eligen dos fechas, desde el vencimiento, y avanza esos días.
- El motivo es obligatorio. Si el socio tiene ingresos en esas fechas, la ventana lo avisa y queda anotado.
- **Con cobro automático**, la inscripción se cancela y el socio recibe un correo para inscribirse otra vez,
  porque Mercado Pago no mueve la fecha del próximo cargo.
- Si el vencimiento cambió en otra pantalla (por ejemplo, con un pago), la API responde 409 y no guarda.
- Para **anular un pago** anterior a un cambio, primero hay que devolver el vencimiento a la fecha que dejó
  ese pago.
- **Congelar a quien está al día no cambia:** administrador y staff directo; el entrenador lo pide.
- Cada cambio, y cada reactivación que corre la fecha, queda en `ajustes_vencimiento` (solo se inserta y se
  lee), en la ficha, en la auditoría (`membresia.ajustar_vencimiento`) y en la hoja "Vencimientos cambiados"
  del informe del mes. Quien queda congelado aparece ahí recién al reactivarlo, que es cuando corre la fecha.
  Al eliminar los datos del socio se borra el motivo y queda el registro.

## Proyección del mes

En Inicio, quien puede ver reportes ve lo **esperado** del mes: lo cobrado más lo que vence de hoy
a fin de mes (con precio especial si lo tiene). Es una estimación que supone que renuevan; lo
vencido y moroso va aparte. No cuenta congelados, inactivos ni planes de menos de 28 días.

## Alta de un socio con su primer pago

Pedido por el dueño de Cosmos (2026-12-09): al inscribir un socio y cobrarle en recepción, el
vencimiento salía a **dos meses** (el alta daba el primer mes por pagado y el pago de recepción sumaba
otro) y el ingreso de ese primer mes no quedaba anotado.

"Nuevo socio" trae marcada la casilla **El socio paga ahora**:

- **Con ella (lo normal):** el formulario pide monto (el precio del plan, editable), medio y referencia.
  La membresía parte **sin periodo pagado** y el primer pago, con la fecha de hoy, lo cubre por la misma
  regla de todos los pagos. Con inicio hoy y un plan de 1 mes, vence en 1 mes. El pago es un pago como
  cualquier otro: suma al ingreso del mes del Dashboard, sale en el historial y en el Excel, se puede
  anular y deja el aviso de pago recibido. Se crean el socio, la membresía y el pago en una sola
  transacción (si algo falla no queda nada a medias).
- **Sin ella** ("ya venía con el periodo pagado", por ejemplo un socio que se pasa del cuaderno): el
  campo se llama "Inicio del periodo pagado", el periodo que parte en esa fecha se da por pagado y **no
  se anota ningún pago**. Es lo mismo que hace "Asignar plan" desde la ficha.

Ambos casos muestran "Vence el dd-mm-aaaa" antes de guardar. La API acepta `membresia.primerPago`
(`monto`, `medio`, `referencia`) en `POST /v1/socios`; sin él se mantiene el comportamiento anterior, así
que los clientes antiguos no cambian. Sin migración.

**Socio parecido:** si ya hay alguien con el mismo nombre y apellido, teléfono o correo, "Nuevo socio"
pregunta "¿Es otra persona?" antes de guardar. Nunca impide crear, porque una familia puede compartir
teléfono. En la API, `POST /v1/socios` responde 409 `SOCIO_PARECIDO` sin guardar nada mientras no reciba
`confirmaNuevo: true`. La importación desde Excel no pregunta.

**RUT de 9 cifras:** se acepta (hay RUT provisorios así) si su dígito verificador es correcto, y el
formulario avisa que se revise, porque puede ser un error de tipeo. Con uno guardado, la API no
debe volver a una versión anterior: no podría editar esa ficha.

## Bienvenida al socio

Al inscribir un socio a mano que **aceptó correo**, recibe un mensaje con el nombre del gimnasio, su plan y hasta cuándo está vigente (o cuándo venció). La importación desde Excel no envía nada, para no disparar cientos de correos de golpe. Si el correo falla, el socio queda inscrito igual. Requiere `CORREO_MODO=real` para que llegue de verdad.

## Acceso de soporte

En Gimnasios, el superadmin usa "Entrar" para ver y administrar un gimnasio como su
administrador. Queda registrado como "Soporte COREXA", dura como máximo 8 horas y "Salir del soporte"
vuelve a tu lista de gimnasios como superadmin, sin ingresar otra vez: la sesión de soporte va en su
propia cookie y la tuya se conserva. El dueño ve ese usuario en su lista.

## Control de asistencia

Los socios registran su ingreso mostrando su código QR a una tablet en la entrada. Diseño en
`docs/superpowers/specs/2026-11-28-asistencia-design.md`.

**Activar la tablet** (una vez, sin iniciar sesión en ella). Diseño en
`docs/superpowers/specs/2026-12-29-tablet-activar-y-pantalla-completa-design.md`.

1. **En la tablet:** abrir `app.corexa.cl/tablet`, agregarla a la pantalla de inicio y abrir el ícono
   **"Ingreso"**. En Android hay que elegir "Instalar": "Crear acceso directo" abre con las barras de
   Chrome. Primero el ícono y después el código: en iPad el ícono no comparte la activación con Safari.
2. **En el celular o el computador** de un administrador o staff: Asistencia → Tablets y códigos →
   "Activar una tablet", poner el nombre y pulsar "Crear código".
3. Mostrar el QR a la cámara de la tablet, o escribir el código en ella, y permitir la cámara cuando
   el navegador lo pida.

El código vence a los 10 minutos, sirve una vez y crear otro anula el anterior. Al activarla queda
auditado quién creó el código, nunca el código mismo. Para quien ya está con su sesión en el equipo de
la puerta sigue existiendo "Usar este mismo equipo". Si la tablet se pierde, se desactiva desde la
misma sección. No borrar los datos del navegador de la tablet: habría que activarla de nuevo.

**Dejarla solo para ingresos.** COREXA no puede bloquear los botones del equipo; lo hace la tablet:

- **Android:** ajustes → seguridad → "Fijar aplicación" (según la marca, "Fijación de apps" o "Fijar
  pantalla"), con la opción de pedir el PIN para salir. Abrir "Ingreso" y fijarlo.
- **iPad:** ajustes → accesibilidad → "Acceso guiado", con un código. Abrir "Ingreso" y pulsar tres
  veces el botón.
- En los dos: enchufada, con un PIN que solo sepa quien administra y sin contraseñas guardadas en el
  navegador. Conviene no instalar el panel en esa tablet.

**Se mantiene sola.** Desde el ícono se ve a pantalla completa (en iPad queda la hora arriba), la
pantalla no se apaga mientras "Ingreso" está abierto y la cámara vuelve al encenderla. Para tomar las
versiones nuevas se recarga sola si lleva 12 horas o más abierta, entre las 3 y las 5 de la mañana o
al encender la pantalla. No lo hace sin conexión ni si el navegador volvería a preguntar por la
cámara; en ese caso hay que cerrarla y abrirla después de publicar. Si la pantalla se apaga igual
(batería baja o un iPad antiguo), ponerla en "Nunca" en los ajustes del equipo.

Las tablets que ya estaban activas siguen funcionando: solo hay que recargarlas una vez. Para la
pantalla completa se agrega el ícono; en Android conserva la activación, y en iPad hay que activarla
de nuevo desde el ícono y desactivar la anterior en la lista.

**Códigos de los socios:** se ven en la ficha, se imprimen como tarjeta o se envían por correo (la
bienvenida ya lo incluye). "Cambiar código" invalida el anterior al instante. Para que el socio lo
tenga en su celular con un toque, ver [Mi carnet](#mi-carnet).

**Cartel de entrada** (complementa la tablet): un QR impreso que cada socio escanea con su celular
para marcar escribiendo su RUT. Diseño en `docs/superpowers/specs/2026-11-29-asistencia-cartel-design.md`.

- El administrador lo crea en Asistencia → Tablets y códigos → "Cartel de entrada", lo imprime y lo
  pega en la entrada. "Cambiar QR" o "Desactivar cartel" dejan sin efecto el impreso.
- La respuesta es siempre la misma ("Si estás inscrito…"), sea o no socio: con solo un RUT no se
  puede averiguar nada de otra persona. Quien no aparece en Asistencia → Hoy no quedó registrado.
- Un socio inactivo queda registrado con alerta. Por el cartel, una nueva visita cuenta si pasaron
  3 horas desde la anterior.
- Máximo 40 RUT distintos (y 200 solicitudes) cada 15 minutos por IP. En Render la IP del cliente
  se toma de `IP_CLIENTE_CABECERA=cf-connecting-ip` (ya está en `render.yaml`).

Necesita conexión a internet, y la API en un plan de Render que no se suspenda: en el plan gratis la
primera lectura tras una pausa puede tardar hasta un minuto.

**No registrar el ingreso de quien tiene deuda** (opcional, apagado por defecto). En Configuración,
la casilla "No registrar el ingreso de quien tiene deuda o no está inscrito". Encendida, el cartel,
la tablet y el registro manual no registran el ingreso de un socio vencido, moroso, sin plan o
inactivo, y lo envían a recepción. Diseños en
`docs/superpowers/specs/2026-12-03-bloqueo-ingreso-con-deuda.md` y, para la tablet,
`docs/superpowers/specs/2026-12-28-tablet-bloqueo-con-deuda-design.md`.

- El software no cierra ninguna puerta: solo deja de registrar el ingreso y lo dice.
- En el cartel, quien debe y quien no está inscrito ven **exactamente el mismo mensaje**: como solo
  se pide el RUT, así nadie averigua con un RUT ajeno si una persona debe.
- La tablet muestra una pantalla roja, "Ingreso no habilitado. Acércate a recepción.", sin nombre ni
  motivo: la ve cualquiera que esté en la entrada. Rechaza desde el primer día vencido, también dentro
  de los días de gracia.
- En recepción el motivo sí se explica, y el administrador o el staff pueden autorizar el ingreso, con
  un motivo que queda auditado. El entrenador lo pide y uno de ellos lo aprueba. Al autorizar, el
  ingreso queda registrado: el socio no vuelve a pasar su código.
- Antes de encenderlo en un gimnasio, cargar los socios y revisar la lista de Morosos.

### Asistencia por plan

Asistencia → Reportes muestra, plan por plan y en las fechas elegidas, los ingresos, las personas
distintas que vinieron, las visitas por persona y cuántos no vinieron. Diseño en
`docs/superpowers/specs/2026-12-30-asistencia-por-plan-design.md`.

- **Cada ingreso guarda el plan que el socio tenía al entrar** (`asistencias.plan_id`): cambiarlo de
  plan no altera los meses pasados. Los ingresos anteriores a la publicación quedaron con el plan que
  cada socio tenía ese día. "Excedieron su plan" usa la misma regla.
- Quien cambió de plan dentro de las fechas cuenta como persona en los dos planes; sus ingresos se
  reparten y no se duplican.
- **"No vinieron"** es un dato de hoy: los socios activos que hoy tienen ese plan y no entraron en esas
  fechas. "Sin plan" son los ingresos de quien no tenía ningún plan asignado; quien debe sigue contando
  en el suyo.
- Un plan que ya tiene ingresos no se puede eliminar, solo desactivar.
- Está también en el Excel de asistencia (columna "Plan", la última), en la hoja Asistencia del informe
  del mes y en Reportes ("Ingresos por plan").

## Mi carnet

El socio abre su QR de ingreso desde un ícono en la pantalla de inicio de su celular, sin cuenta ni
contraseña. Diseño en `docs/superpowers/specs/2026-12-25-mi-carnet-design.md`.

**Encenderla:** nace apagada en todos los gimnasios. Solo el superadmin la enciende, en la página del
gimnasio → "Editar datos" → "Mi carnet". **Solo sirve si el gimnasio usa la tablet en la entrada:** es
lo único que lee el QR del socio. Apagada, el enlace no abre y la ficha y los correos quedan sin él.

- **El socio** abre `/carnet/<código>` y ve su nombre de pila, su QR y hasta cuándo vale su plan.
  Congelado o sin plan dice "Pasa por recepción"; inactivo, lo mismo y sin QR.
- **Pagar** aparece si el gimnasio tiene el cobro en línea encendido y el plan está por vencer, vencido
  o moroso. No aparece a quien tiene un cobro automático en curso: pagar a mano duplicaría el cargo.
- **En la pantalla de inicio:** en Android sale el botón cuando el navegador lo permite; en iPhone, los
  pasos. Necesita internet al abrirlo; "Guardar imagen" deja el QR en las fotos.
- **El ícono y la parte de arriba del carnet llevan el logo del gimnasio**, si lo subió en Configuración;
  si no, el ícono es el de COREXA y el carnet no lleva imagen. El ícono se llama siempre "Mi carnet". Lo
  entrega `GET /v1/carnet/<código>/icono/<192|512>`, que responde el de COREXA cuando el código no sirve,
  para no decir cuáles existen. En Android el logo llena el círculo del ícono: el manifiesto declara el de 512
  como `maskable`. **Súbelo antes de enviar los enlaces:** el iPhone guarda el dibujo del día
  en que se agregó y no lo actualiza. Android puede actualizarlo solo, sin garantía. Un logo guardado antes
  de esta versión hay que subirlo otra vez, o Android puede cortarle los bordes.
- **Recepción** (administrador, staff y entrenador) lo manda desde la ficha del socio → "Mi carnet":
  "Copiar enlace", "Enviar por WhatsApp" (solo a socios activos, con celular y permiso) o por correo.
- **A todos a la vez:** Asistencia → Tablets y códigos → "Enviar los pendientes" manda el correo a quien
  todavía no recibe su enlace, aunque ya tuviera el QR. Si se agota el cupo diario de Resend se
  detiene, y los que faltan salen al volver a pulsarlo otro día.
- **"Cambiar código"** ofrece dos acciones. En las dos, el QR anterior, la tarjeta impresa y las fotos
  dejan de servir de inmediato.
  - **Cambiar solo el QR:** perdió la tarjeta o anda circulando una foto de su QR. El enlace y el ícono
    siguen sirviendo y muestran el QR nuevo la próxima vez que se abren. "Enviar los pendientes" no le
    escribe de nuevo a quien ya tenía el enlace.
  - **Cambiar QR y enlace:** el enlace le llegó a otra persona o perdió el celular. Necesita el enlace
    nuevo y agregar el ícono otra vez.

  Con Mi carnet apagado no hay que elegir: cambian siempre los dos.

- **Seguridad:** el código del enlace es distinto al del QR y al del enlace de pago, y no va en los
  registros ni en la auditoría. La página no se guarda en el celular ni aparece en buscadores. Quien
  tenga el enlace ve el QR: si se filtra, hay que usar "Cambiar QR y enlace", porque cambiar solo el QR
  no sirve. Si además mostraba "Pagar", se genera también un enlace nuevo en "Pago en línea": son dos
  códigos distintos. Máximo 300 solicitudes cada 15 minutos por conexión, porque muchos socios
  comparten el wifi del gimnasio.

**Antes de encenderla, subir el logo del gimnasio y probar a mano:** que la tablet lea el QR desde la pantalla de un celular, y
agregar el ícono en un iPhone y en un Android reales (también en uno que ya tenga instalado el panel).
Antes de "Enviar los pendientes", comparar la cantidad de socios con correo con el cupo diario de
Resend: es el mismo de los recordatorios y de la recuperación de contraseña.

## Lista de rescate

Asistencia → **Rescate** muestra a los socios con plan que dejaron de venir, para escribirles antes
de que no renueven. La usan el administrador, el staff y los entrenadores (`rescate.gestionar`).
Diseño en `docs/superpowers/specs/2026-12-25-lista-de-rescate-design.md`.

**Encenderla:** nace apagada en todos los gimnasios. Solo el superadmin la enciende, en la página del
gimnasio → "Editar datos" → "Lista de rescate". Quien ya tiene el panel abierto la ve al recargar.
Apagada, la pestaña no aparece y la API responde 403.

- **Quién aparece:** socio activo, con membresía activa y no moroso, que marcó ingreso alguna vez y
  lleva 7 días o más sin venir. El plazo parte en lo más reciente entre su último ingreso, el inicio
  y la reactivación de su membresía.
- **Quién no:** los congelados y los morosos (ya están en Morosos). De quienes nunca han marcado solo
  se muestra la cantidad: puede que vengan y no marquen.
- **WhatsApp:** abre el mensaje listo y la persona lo envía. Solo si el socio tiene celular y aceptó
  WhatsApp desde el 2026-12-28 a las 11:44 de Chile, cuando el permiso empezó a decir "y si dejo de
  venir". Quien lo aceptó antes muestra "Falta el permiso nuevo" y sigue en la lista; se renueva al
  completar "Actualiza tus datos". El resto de los usos de WhatsApp no cambia. El mensaje no menciona
  días, plan ni deuda, y abrirlo no anota nada. Límite conocido: un "Sí" importado de un Excel queda
  con la fecha de la importación y cuenta como permiso nuevo.
- **"Ya lo contacté"** se marca a mano y se puede deshacer el mismo día. El socio sale de la lista por
  14 días y pasa a "Contactados en los últimos 30 días", que dice si volvió.
- **Si el gimnasio no registra ingresos hace 7 días o más**, la lista lo avisa y no muestra a nadie:
  todos parecerían ausentes.
- Encendida, reemplaza al recuadro "Dejaron de venir (15 días o más)" de Reportes.
- Se guarda quién contactó a quién y cuándo (`contactos_rescate`), nunca el texto ni la respuesta.
  Se borra al eliminar los datos del socio, y restaurarlo no lo recupera.

**Antes de encenderla, revisión legal del aviso de privacidad:** hoy solo declara avisos de
vencimiento. Frase propuesta: "Escribirte si dejas de venir, solo si aceptaste recibir avisos por
WhatsApp o correo." Falta saber si basta con esa frase o si hay que pedir el permiso de nuevo.

## Actualiza tus datos

El socio completa sus propios datos desde un QR o un enlace, y recepción solo los aprueba. Sirve para
las fichas que se importaron incompletas. Diseño en
`docs/superpowers/specs/2026-12-25-actualiza-tus-datos-design.md`.

**Encenderla:** nace apagada en todos los gimnasios. Solo el superadmin la enciende, en la página del
gimnasio → "Editar datos" → "Actualiza tus datos". Quien ya tiene el panel abierto la ve al recargar.
Apagada, el enlace no aparece en Socios, la API responde 403 y el QR deja de servir.

- **El QR:** en Socios → **Datos por aprobar**, el administrador o el staff lo crean, copian el enlace
  e imprimen el cartel. Es distinto al del cartel de ingreso. Al cambiarlo o desactivarlo, el anterior
  deja de servir.
- **El socio** abre `/mis-datos/<código>` y envía nombre, apellido, RUT, fecha de nacimiento, celular y
  correo. La respuesta es siempre la misma: nunca dice si es socio ni muestra lo guardado.
- **La fecha de nacimiento es obligatoria** y no puede ser futura, también directo a la API. No hay edad
  mínima, pero a un menor lo autoriza un adulto (abajo). Recepción ve la edad y, si es
  menor de 18 años, "Menor de edad", en el envío y en la ficha; no bloquea cobrar. Al
  aprobar sigue la regla de los demás datos (lo vacío se completa y lo distinto se cambia solo si se
  elige) y la auditoría anota el nombre del campo, nunca la fecha. En "Nuevo socio", "Editar socio" y la
  importación sigue siendo opcional.
- **Filtro Edad, en Socios:** Menores de edad, Mayores de edad y Sin fecha de nacimiento. La edad se
  calcula con el día de Chile (quien nació un 29 de febrero cumple el 1 de marzo en un año no bisiesto).
  Los envíos anteriores a este cambio no traen fecha: se ven "Sin fecha de nacimiento" y se aprueban igual.
- **El correo es obligatorio**, y también la casilla "Acepto recibir por correo los avisos de mi plan y
  mis pagos": sin ellos no se envía, tampoco directo a la API. Quien no quiera recibir correos actualiza
  sus datos en recepción, donde el correo sigue siendo opcional ("Nuevo socio", "Editar socio" y la
  importación no cambian). Los envíos recibidos antes de este cambio pueden venir sin correo o sin permiso, y
  se aprueban igual.
- **A un menor de 18 lo autoriza un adulto**, según la fecha que escribe. En vez de su correo y las
  casillas se le pide el nombre de su mamá, papá o tutor, quién es y su correo. A ese correo llega un
  enlace (`/firmar/<código>`) que dura 7 días y admite una respuesta; uno nuevo anula el anterior y al
  quinto RUT equivocado se bloquea. El adulto escribe el RUT del menor, ve los datos, pone su nombre y su
  RUT, y autoriza o no. Si autoriza, recibe una copia.
  - El correo no lleva nada escrito en el formulario, solo el nombre del gimnasio. Salen a lo más 5 al día
    por destino y 100 por gimnasio (en memoria); al pasarse, el envío se guarda igual y recepción ve que
    el correo no salió.
  - **Recepción no puede aprobar ni crear al socio** sin esa respuesta: lo exige la API. Puede enviar el
    correo de nuevo, corregirlo o usar "Autorizó en recepción" (queda quién lo registró). Si el adulto
    dijo que no, solo queda descartar.
  - Al aprobar, el correo del adulto y sus permisos pasan a la ficha: los avisos le llegan a él.
  - El menor puede dejar también su propio correo. Se ve en la ficha como dato de contacto y no se le
    escribe: el rescate usa WhatsApp al celular de la ficha, si el adulto lo aceptó.
  - La constancia (`autorizaciones`) guarda el texto que aceptó. Con el socio ya asignado, la aplicación no
    la puede cambiar ni borrar; si se eliminan los datos del socio, se conserva 5 años y se purga.
  - Los envíos de menores anteriores a este cambio, con la casilla marcada, se aprueban como antes. Quien
    cumple 18 mientras espera ya no la necesita.
- **Permisos de aviso:** la casilla de WhatsApp es opcional y dice para qué es ("sobre mi plan y mis pagos, y si dejo
  de venir"), con el mismo sentido que en "Nuevo socio" y "Editar socio". Un permiso ya dado sigue
  vigente si cambia el número o el correo, y la página lo avisa. Aceptar de nuevo WhatsApp renueva la
  fecha del permiso con la del envío (nunca retrocede): "Datos por aprobar" lo muestra como "permiso
  antiguo → permiso nuevo" si el anterior no servía para la lista de rescate, y la auditoría anota
  `whatsappRenovado`. El permiso de correo conserva su fecha.
- **Recepción** (administrador, staff y entrenador, `datos_socio.revisar`) ve los envíos del más antiguo
  al más nuevo. COREXA propone la ficha por RUT o, si a la ficha le falta el RUT, por nombre y teléfono.
  Si no está segura, se busca a mano. **Nada se aprueba solo.**
- **Al aprobar**, lo vacío se completa y lo distinto se cambia solo si se elige. A quien no tiene plan se
  le puede dar uno con su vencimiento, y se ve la deuda antes de guardar. No registra ningún pago.
- **No se puede aprobar** si el RUT enviado ya es de otra ficha, ni si el socio volvió a enviar sus datos
  mientras se revisaban: hay que mirarlos de nuevo.
- **Quien no está en Socios** se inscribe desde ahí mismo: "Crear como socio nuevo" abre "Nuevo socio" con
  lo que envió, para elegir su plan y su primer pago. El envío sale de la lista al guardar; si se cancela,
  sigue ahí. La dirección lleva solo el id del envío, nunca los datos.
- **Si se parece a alguien** (mismo nombre y apellido, teléfono o correo, hasta 5, también inactivos),
  primero pregunta si es esa persona. "Es esta persona" abre la comparación con el cambio de RUT marcado: así
  un RUT provisorio pasa al definitivo sin perder plan, pagos ni asistencias. Si es otra, se crea igual.
- **Permisos al crear:** si no se cambia el celular o el correo, se guardan con la fecha en que la
  persona marcó la casilla; si se cambia, con la de ese momento. La auditoría anota `envioId` y `declaroEdad`.
- **BAJA de WhatsApp:** vale para el número, aunque la haya respondido otro socio que lo comparte. Un envío
  anterior a esa BAJA no activa WhatsApp, ni al crear ni al aprobar; si la persona vuelve a aceptar, se
  activa en su ficha, que pide confirmarlo.
- **Límites:** 5 envíos por hora para un mismo RUT, 40 RUT distintos cada 15 minutos por conexión y 500
  envíos sin revisar por gimnasio.
- **Lo enviado se borra** al aprobar o descartar, a los 30 días si nadie lo revisa y al eliminar los
  datos del socio. La auditoría guarda ids y nombres de campos, nunca los datos. Si la ficha eliminada
  no tenía RUT ni teléfono, COREXA no puede reconocer su envío y hay que descartarlo a mano.

La revisión legal quedó resuelta: la conservación de los envíos está en el aviso de privacidad desde el
2026-12-27, y la edad y los permisos, desde el 2026-12-28.

## Alta y baja de gimnasios

Solo el superadmin.

- **Al crear un gimnasio**, su administrador recibe por correo la contraseña temporal y el enlace de ingreso, y debe cambiarla al entrar. La contraseña se muestra además en pantalla, junto con qué pasó con el correo: enviado, modo simulado, dirección fuera de `CORREO_SOLO_A` o envío fallido. Para que llegue de verdad hacen falta `CORREO_MODO=real` y sus variables.
- **Eliminar** solo es posible si el gimnasio **no tiene socios ni pagos a la plataforma**: borra el gimnasio, sus usuarios, sesiones, planes y su suscripción, y no se puede deshacer. Con socios se desactiva; con pagos a la plataforma se cancela o suspende su suscripción. La auditoría se conserva hasta los 2 años ([Borrado automático](#borrado-automático)).
- **Cambiar el correo del administrador** (en "Editar datos") quita de la bitácora el nombre y el
  correo que tenía; queda qué cuenta era, quién hizo el cambio y cuándo. Si ahora es otra persona,
  conviene crearle su propio usuario en _Usuarios_: si no, lo que registró la anterior queda a su
  nombre.
- **Eliminar un usuario staff o entrenador** (2026-12-04): en la página del gimnasio, tarjeta _Usuarios_, el superadmin pulsa _Eliminar_ y escribe el correo para confirmar. Solo sirve para un usuario **staff o entrenador que nunca hizo nada**: la base lo decide con `eliminar_usuario_sin_actividad()`, y si cualquier tabla lo guarda como autor (un pago, una membresía, un ingreso, un cartel, una importación...) responde 409 y no cambia nada; en ese caso se desactiva desde Usuarios. Al borrarlo se van sus sesiones y enlaces de recuperación, su correo queda libre para crearlo de nuevo, y queda en la auditoría (`usuario.eliminar`). No borra administradores, usuarios de soporte ni al superadmin, y el administrador del gimnasio no puede hacerlo. _Eliminar_ aparece solo en cuentas activas de un gimnasio abierto; en las demás lo reemplaza _Eliminar sus datos_ ([Eliminar los datos de una cuenta del panel](#eliminar-los-datos-de-una-cuenta-del-panel)).

## Roles del gimnasio

Pedido del usuario el 2026-12-04. Hay tres roles dentro de un gimnasio; los permisos viven en `packages/shared/src/permisos.ts` y la API los exige (el panel solo oculta lo que no se puede usar).

| Rol           | Qué puede                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Administrador | Todo en el gimnasio, incluidos los usuarios y la suscripción a COREXA. Es el único que acepta los términos.                                                                                                                                                                                                                                                                                                                                           |
| Staff         | Lo mismo que el administrador en lo del gimnasio (socios, planes, pagos y su anulación, importar, configuración, reportes, asistencia). No gestiona usuarios ni la suscripción. **Pide** no cobrar meses, congelar a quien debe y cambiar un vencimiento: lo aprueba solo un administrador.                                                                                                                                                           |
| Entrenador    | Socios, membresías, registrar pagos, ver planes, Morosos y asistencia. **No ve lo contable:** ingresos del mes, gráfico y proyección, reportes ni Excel. Tampoco anula pagos, edita planes, cambia el plan de un socio, importa, configura ni elimina datos de socios: **pide** anular un pago, autorizar un ingreso, crear o cambiar un plan, poner o quitar un precio especial, congelar y reactivar (ver más abajo), y lo mismo que pide el staff. |

- **Cada usuario nuevo recibe un correo** con un botón (vence en 72 horas, sirve una vez) para crear su propia contraseña. La contraseña temporal sigue existiendo solo como respaldo: el panel la muestra si el correo no salió, y desde _Usuarios_ se puede **reenviar el acceso** a quien aún no la crea. El correo sale con el mismo cuidado que el del administrador: con `CORREO_SOLO_A` (lista de prueba) o en modo simulado no llega a nadie.
- El superadmin también crea usuarios con rol y reenvía accesos desde la página del gimnasio (_Nuevo usuario_, _Reenviar acceso_), sin entrar como soporte; el correo y la auditoría son los mismos.
- Solo el administrador crea, edita y desactiva usuarios desde su panel. No puede editar su propia cuenta desde ahí ni el acceso de "Soporte COREXA".
- Un gimnasio puede tener varios administradores; el que el superadmin ve como "el administrador" es el primero que se creó.
- **Cambiar el rol de un usuario que ya existe lo hace solo el superadmin** (el administrador del gimnasio no): en la página del gimnasio, tarjeta _Usuarios_, _Cambiar rol_. La base lo decide con `cambiar_rol_usuario()` (la aplicación no puede actualizar `rol` directo): nunca toca al superadmin ni al acceso de soporte, y no deja al gimnasio sin un administrador activo. Queda auditado (`usuario.cambiar_rol`, con el rol anterior y el nuevo) y vale al instante: la sesión abierta con el rol anterior deja de servir y al volver a entrar ya tiene el nuevo.

### Solicitudes de aprobación

Diseño: [docs/superpowers/specs/2026-12-05-aprobaciones-y-avisos.md](docs/superpowers/specs/2026-12-05-aprobaciones-y-avisos.md). Pedido del usuario para Cosmos el 2026-12-04/05. **Etapas 1, 2 y 3 hechas:** la cola, la bandeja y dos tipos de solicitud, los avisos al celular, y los pedidos de planes, precio especial, congelar y reactivar. Falta eliminar datos de un socio (etapa 4); cada etapa se diseña y se publica por separado.

- El **entrenador no gana ningún permiso directo**: en las mismas pantallas, el botón dice **Pedir anulación** (en el historial de pagos) o **Pedir autorización** (al registrar el ingreso de quien no está habilitado), con un motivo. Los pedidos de planes y membresías están más abajo. Sin la cola sigue recibiendo 403.
- **Aprueban el administrador y el staff** (cambiar un vencimiento o congelar a quien debe, solo el administrador), desde **Solicitudes** (menú, grupo Gestión). El menú muestra cuántas hay por aprobar y se actualiza cada 30 segundos y al volver a la app. El entrenador ve solo las suyas, en **Mis solicitudes**, con el motivo si se rechazan.
- **Al aprobar, el servidor ejecuta la acción real** con las reglas de hoy, como el aprobador y con el solicitante en la auditoría (`solicitud.crear`, `solicitud.aprobar`, `solicitud.rechazar`, `solicitud.no_aplicable`). Si la acción ya no corresponde (el pago ya se anuló, ya hay un pago posterior), la solicitud queda **"Ya no se pudo aplicar"** sin efecto parcial.
- **Una sola pendiente por tipo y entidad**, y dos aprobadores a la vez no la ejecutan dos veces (la fila se bloquea al resolver). Rechazar exige un motivo, que ve quien pidió.
- **Vencen solas:** anular un pago y los pedidos de planes y membresías a las 24 horas; autorizar un ingreso a los 10 minutos. El estado "vencida" se calcula al leer; no se audita.
- **Autorizar un ingreso exige el bloqueo encendido** (Configuración); con el bloqueo apagado el ingreso se registra sin pedir nada. Al aprobar, el ingreso se registra en ese momento.
- La tabla `solicitudes_aprobacion` tiene RLS por gimnasio y la aplicación no puede borrar filas. Al **eliminar los datos de un socio** (Ley 21.719) se redactan el motivo de pedido y de rechazo de sus solicitudes, las que estaban pendientes quedan cerradas y ya no se pueden pedir otras, y **Restaurar** devuelve los textos. Aprobar una **anulación de pago** pide confirmar; el resto se aprueba con un toque (autorizar un ingreso vence en 10 minutos y los cambios de planes y membresías se pueden deshacer).

#### Planes y membresías (etapa 3)

Plan: [docs/superpowers/plans/2026-12-06-aprobaciones-etapa-3.md](docs/superpowers/plans/2026-12-06-aprobaciones-etapa-3.md). El entrenador pide cinco cosas más; lo que se pide pasa por las mismas funciones que usan el administrador y el staff, con las mismas reglas.

- **Qué puede pedir:** `crear_plan` (**Pedir plan nuevo**, en Planes), `editar_plan` (**Pedir cambio**, en cada plan: precio, duración, nombre, visitas), `precio_especial` (**Pedir precio especial / cambio de precio / quitarlo**, en la ficha del socio), `congelar` (**Pedir congelar**) y `reactivar` (**Pedir reactivar**). Todas llevan un motivo y vencen a las 24 horas.
- **No puede pedir activar ni desactivar un plan:** eso lo decide un administrador (el formulario no muestra "Plan activo" al pedir, y la API lo rechaza con 400 si llega distinto).
- **Al pedir se prueba la acción y se deshace** (`SAVEPOINT` + `ROLLBACK`): el entrenador recibe al instante el mismo error que recibiría el administrador (socio vencido, fecha fuera de rango, nombre repetido...) y no queda nada escrito.
- **La solicitud guarda una huella de lo que vio** (`datos`, que no cambia: sin permiso `UPDATE`): la versión del plan (`actualizadoEn`) al editar un plan, y la membresía (`membresiaId`) en precio especial, congelar y reactivar. Si al aprobar el plan cambió (lo editó un administrador mientras esperaba) o el socio ya tiene otra membresía, la solicitud queda **"Ya no se pudo aplicar"** con la razón, y no se pisa nada. Lo mismo si una regla de hoy rechaza la acción (un 400): se cierra como no aplicable con el mensaje del campo.
- **Crear un plan** usa un identificador derivado del nombre, así que dos pedidos del mismo nombre no esperan a la vez, y si un administrador crea ese nombre mientras tanto, aprobar queda como no aplicable (nunca dos planes).
- **Reactivar cuenta los días congelados hasta el día de la aprobación** (no hasta el día del pedido).
- **El aprobador ve lo que cambiaría con los datos de hoy** (plan de hoy y propuesto, precio especial de hoy y nuevo, vencimiento antes y después). Una solicitud ya resuelta muestra solo lo pedido.
- **Vencimientos (2026-12-30):** `congelar_con_deuda` y `cambiar_vencimiento` los piden el staff y el entrenador, y los resuelve solo un administrador. Al staff se le muestran sin botones, no le suman en el contador y sus avisos llegan solo a los administradores. Cada rol pide solo lo que no puede hacer directo (`puedePedir`). La solicitud guarda el vencimiento que mostró la pantalla: si cambió antes de aprobar, queda **"Ya no se pudo aplicar"**. Ver [No cobrar meses y cambiar el vencimiento](#no-cobrar-meses-y-cambiar-el-vencimiento).
- **Auditoría:** la acción queda con el aprobador como autor y `solicitadoPorId` con el entrenador (`plan.crear`, `plan.editar`, `membresia.precio_especial`, `membresia.congelar`, `membresia.reactivar`); el motivo es texto libre y no va a la auditoría.

#### Avisos al celular (etapa 2)

Plan: [docs/superpowers/plans/2026-12-05-avisos-etapa-2.md](docs/superpowers/plans/2026-12-05-avisos-etapa-2.md). Quien aprueba se entera de una solicitud nueva con el celular bloqueado.

- **Qué dice el aviso:** siempre lo mismo, "COREXA Gym · Hay una solicitud por aprobar". **Nunca** lleva un nombre, un monto, un RUT ni un motivo (se ve con la pantalla bloqueada). Al tocarlo abre Solicitudes.
- **Quién lo recibe:** los usuarios activos del gimnasio, que no sean quien pidió, con permiso para resolver ese tipo de solicitud (hoy, administrador y staff). Quien desactiva a un usuario o le cambia el rol deja de recibirlos.
- **Cómo se activa:** cada persona, en cada aparato, desde **Solicitudes → Avisos en este celular → Activar avisos** (acepta el permiso del navegador). **Cerrar sesión da de baja el aparato**: la baja espera 2 segundos como máximo y sigue, así que no frena la salida; pero si no hay red, el cierre de sesión en sí ya fallaba antes de esta etapa (límite conocido) y ese aparato puede seguir activo en la API hasta que el servicio de push responda que ya no existe. Al abrir la tarjeta, el panel vuelve a confirmar el aparato en la API, así que lo que dice la tarjeta coincide con lo que el servidor sabe.
- **Si a una persona no le llegó ningún aviso** (no activó ningún aparato, o todos fallaron) recibe un **correo genérico** con un enlace a Solicitudes, **salvo en una autorización de ingreso**: vence a los 10 minutos y un correo llegaría tarde. El correo respeta `CORREO_SOLO_A`.
- **Un aviso caído nunca impide pedir ni resolver** una solicitud: sale después de responder, y si falla solo se registra el tipo del error (nunca la dirección ni las claves del aparato). Cuando algún aparato falla, la API deja una línea «Avisos con fallas» con los códigos de estado (por ejemplo `estado 403`), para poder diagnosticar claves mal puestas. Si el servicio de push responde que el aparato ya no existe (404 o 410), queda inactivo y no se reintenta.
- **Servicios de push aceptados:** solo los de los navegadores (Chrome/Android, Safari/Apple, Firefox y Edge/Windows). El servidor hace una petición a la dirección que entrega el navegador, así que cualquier otra se rechaza (defensa contra SSRF).
- **Los aparatos no se borran** (la aplicación no puede borrar filas): se marcan inactivos en `suscripciones_push`.

Variables de la API (en Render: `corexa-api` → _Environment_; **no** van en `render.yaml`):

| Variable            | Para qué                                                                          |
| ------------------- | --------------------------------------------------------------------------------- |
| `PUSH_MODO`         | `real` para enviar de verdad. Sin definir, en producción queda `apagado`          |
| `VAPID_PUBLIC_KEY`  | Clave pública (la API se la entrega al panel; no hay variable `NEXT_PUBLIC_`)     |
| `VAPID_PRIVATE_KEY` | **Secreto.** Solo en el entorno de la API: nunca en el repositorio, logs ni chats |
| `VAPID_CONTACTO`    | `mailto:<correo de DevQuad>` (o `https://…`): a quién contactan los servicios     |

Genera el par con `pnpm --filter @corexa/api push:claves` (no guarda nada: imprime y listo) y pega las tres variables en Render. Al arrancar, la API comprueba que la clave pública y la privada sean un par válido y, si no lo son, **no arranca** (con un mensaje que no muestra las claves). **Si cambias las claves** (o las pierdes y generas otro par), las suscripciones hechas con el par anterior dejan de servir: cada persona abre _Solicitudes_ y toca **Activar avisos** de nuevo (la tarjeta lo ofrece sola, porque detecta que la suscripción es de otras claves, y reemplaza la vieja). Con `PUSH_MODO` apagado el panel dice que los avisos no están disponibles y el correo de respaldo sí sale.

**Límites conocidos:**

- **iPhone exige iOS 16.4 o superior y la app instalada** (Compartir → Agregar a pantalla de inicio, y abrirla desde ahí); desde Safari normal no hay avisos.
- **No se puede retirar un aviso a distancia** (iPhone obliga a mostrar cada push): quien toca un aviso de una solicitud ya resuelta la ve como resuelta en la bandeja.
- **El push real no se puede probar en el CI** (necesita el servicio de push del navegador y un teléfono): se cubre con un canal simulado y una prueba manual con el celular del administrador:
  1. Confirmar la versión de iOS y que abre COREXA desde el ícono.
  2. Cargar las variables en Render y esperar el reinicio de la API.
  3. El administrador activa los avisos en Solicitudes.
  4. Un entrenador (o cuenta de prueba) pide anular un pago de prueba: el aviso debe llegar con el teléfono bloqueado y decir solo "Hay una solicitud por aprobar".
  5. Cerrar sesión en ese aparato y repetir el paso 4: no debe llegar nada.

## Plataforma comercial (superadmin)

Diseño: [docs/superpowers/specs/2026-12-02-plataforma-comercial.md](docs/superpowers/specs/2026-12-02-plataforma-comercial.md). Es el negocio de COREXA como producto: qué planes vende, cómo paga cada gimnasio y quién necesita atención. Solo el superadmin, bajo `/v1/plataforma`.

- **Planes comerciales** (`/planes-comerciales`): nombre, precio mensual y tope de socios. El tope solo informa; no bloquea.
- **Suscripción de cada gimnasio** (`/gimnasios/<id>`): plan, precio propio con motivo, prueba gratis y quién lo recomendó. El estado se calcula: sin pago, en prueba, al día, por vencer (7 días), vencida, suspendida o cancelada. Nada cobra ni bloquea por sí solo.
- **Pagos por transferencia**: los registras tú al verlos en tu banco, por 1 a 24 meses. Pagando a tiempo se suma al vencimiento; atrasado, cuenta desde el pago. Un envío repetido no duplica el pago (`claveEnvio`). Se anula solo el último, con motivo.
- **Suspender o cancelar** cierra el acceso del gimnasio y sus sesiones, sin borrar datos en ese momento. Si pasa 2 años cancelado, se borran las cuentas de su equipo ([Borrado automático](#borrado-automático)); suspenderlo no borra nada. El sistema sugiere suspender con más de 7 días de atraso; la decisión es tuya. Reactivar lo devuelve.
- **Lo que ve el superadmin de cada gimnasio son solo cantidades**, que entrega la función `plataforma_uso_gimnasios()` (únicamente para el superadmin): socios por estado, último pago, última asistencia, último ingreso del administrador y seis pasos de puesta en marcha. Nunca datos de socios ni el dinero que cobra el gimnasio. Un test lo comprueba.
- Las tablas `planes_comerciales`, `suscripciones` y `pagos_suscripcion` las escribe solo el superadmin; cada gimnasio lee lo suyo. Única excepción: al confirmarse un [pago en línea de COREXA](#pagar-corexa-en-línea), el módulo `pago-corexa` registra ese pago y extiende la vigencia de ese gimnasio.
- **Datos para transferir** (`/planes-comerciales`): el superadmin los escribe una vez y cada administrador los ve en **Mi suscripción**. Es un ajuste de la plataforma, sin redeploy.
- **Mi suscripción** (`/suscripcion`, solo el administrador del gimnasio): su plan, hasta cuándo está pagado, cómo pagar, su historial de pagos y el botón **Ya transferí**. Ese aviso (fecha, monto, meses y número de operación) queda pendiente; el superadmin lo ve en la lista y en la página del gimnasio, y lo **confirma** (se registra el pago) o lo **rechaza** con un motivo. Un gimnasio tiene a lo más un aviso pendiente. No ve notas internas ni el motivo de su precio.

### Día de cobro

Diseño: [2026-12-14-dia-de-cobro-design.md](docs/superpowers/specs/2026-12-14-dia-de-cobro-design.md). Todos los gimnasios le pagan a COREXA el mismo día del mes, el **25**, para que la plata llegue antes del cobro de Render (el día 2). Migración `20261219000000`.

- **Ajuste de la plataforma:** en `/planes-comerciales` → **Día de cobro** (del 1 al 28, parte en 25). Es el valor con que se parte al asignar un plan; cambiarlo no mueve a los gimnasios que ya tienen suscripción.
- **En cada gimnasio:** al asignar un plan o en **Editar suscripción** se fijan la **Fecha de inicio** (desde cuándo usa COREXA; por defecto hoy) y el **Día de cobro** de ese gimnasio (por defecto el de la plataforma).
- **Un pago ya no cambia el día de cobro.** Antes, un pago atrasado lo movía al día del pago; ahora se mantiene. La vigencia siempre termina en un día de cobro.
- **Cuánto cubre y cuánto cuesta un pago:**
  - Desde donde termina lo pagado, si paga a tiempo; desde la fecha del pago, si pagó atrasado (no se cobra el tiempo sin pagar); desde la fecha de inicio, si es el primer pago. Si ese inicio es tan viejo que su primer día de cobro ya pasó, también cuenta desde la fecha del pago: así el gimnasio no queda vencido justo después de pagar.
  - Si esa fecha cae en el día de cobro: N meses completos, N × precio.
  - Si no, el primer tramo llega hasta el siguiente día de cobro y cuesta `precio × días / 30`, redondeado al peso. Si ese tramo es de menos de 7 días, se suma además un mes completo. El resto de los meses son completos.
- **Dónde se ve el monto:** el gimnasio lo ve en **Mi suscripción** ("Próximo pago: $X, cubre hasta dd-mm-aaaa"); al registrar un pago, el superadmin ve el monto que corresponde (si deja el campo vacío se registra ese) y puede escribir otro.

Ejemplos con un plan de $39.990 y día de cobro 25:

| Caso                                        | Paga                     | Cubre hasta |
| ------------------------------------------- | ------------------------ | ----------- |
| Empieza el 15-12, paga 1 mes                | $13.330 (10 días)        | 25-12       |
| Empieza el 22-12, paga 1 mes                | $43.989 (3 días + 1 mes) | 25-01       |
| Vigente hasta el 25-12, paga a tiempo 1 mes | $39.990                  | 25-01       |
| Vigente hasta el 25-12, paga el 03-01       | $29.326 (22 días)        | 25-01       |
| Empieza el 25-12, paga 2 meses              | $79.980                  | 25-02       |
| Prueba hasta el 20-12, paga a tiempo        | $46.655 (5 días + 1 mes) | 25-01       |

**Mover un gimnasio que ya existía al 25.** Su día de cobro es el de su primer pago y no cambia solo. Para moverlo: página del gimnasio → **Editar suscripción** → **Día de cobro** = 25. El siguiente pago trae el tramo proporcional hasta el 25 (al registrarlo se ve el monto que corresponde). Un gimnasio que no se toca sigue pagando como hasta ahora.

**Gimnasios existentes sin día de cobro** (`dia_cobro` vacío: en prueba o que nunca han pagado). En su próximo pago se les cobra con el día de la plataforma (25) y un primer pago proporcional. Para que uno conserve su día de antes, el superadmin lo fija en **Editar suscripción** → **Día de cobro**.

### Pasar a Pro

Diseño: [2026-12-14-pedir-pro-design.md](docs/superpowers/specs/2026-12-14-pedir-pro-design.md). El administrador de un gimnasio en Básico compara los dos planes en **Mi suscripción** (tarjeta **Planes**, una tabla con lo que trae cada uno), pide el Pro y transfiere solo la diferencia. El superadmin lo confirma y el Pro se activa. Migraciones `20261219000100` (tabla `solicitudes_plan` y tipo de pago) y `20261219000200` (el gimnasio puede leer el plan comercial al que apunta su propia solicitud; los demás planes siguen sin ser visibles para él).

**Cuándo aparece la oferta.** Todo a la vez:

1. El [cobro en línea](#cobro-en-línea) está disponible en el servidor (`PAGOS_MODO` distinto de `apagado` y `MP_CLAVE_CIFRADO` configurada). Así nadie paga un Pro que no puede usar; con el cobro apagado la tarjeta no aparece y la API rechaza la solicitud.
2. Hay un plan comercial activo con **Cobro en línea (plan Pro)**. Si hay varios, se ofrece el más barato.
3. El plan del gimnasio no tiene esa función.
4. La suscripción no está suspendida ni cancelada.

La piden solo los administradores del gimnasio; el acceso de soporte no puede.

**Qué compara la tabla.** Las filas están en `apps/admin/src/components/suscripcion/comparar-planes.tsx`: al publicar una función nueva para los gimnasios, agrégala ahí. Quien ya está en Pro ve la misma tabla, sin precios. Solo van funciones que se pueden usar: el cobro automático y el WhatsApp automático se agregan cuando se enciendan.

**Cuánto se paga.** El monto lo calcula la API al pedir, se guarda con la solicitud y no cambia después.

| Situación                       | Paga para activar                        | Después                          |
| ------------------------------- | ---------------------------------------- | -------------------------------- |
| Mensualidad al día o por vencer | La diferencia por lo que le queda pagado | Precio Pro                       |
| En periodo de prueba            | Nada                                     | Precio Pro al terminar la prueba |
| Vencida o sin pagos             | Una mensualidad a precio Pro             | Precio Pro                       |

La diferencia es `precio Pro − precio que paga hoy` (cuenta un precio especial). Lo que le queda se cuenta desde hoy hasta el vencimiento: los meses completos pagan la diferencia entera y los días sueltos pagan `diferencia × días / 30` (con tope de un mes), redondeado al peso. Si vence hoy, o la diferencia es cero o negativa, no paga nada. Ejemplo con Básico $39.990 y Pro $59.990 (diferencia $20.000): le quedan 15 días, paga $10.000; le queda 1 mes, $20.000; le quedan 6 meses, $120.000.

**Qué hace el gimnasio.** **Pedir Pro** abre un diálogo con cuánto transferir y por qué, los datos para transferir, el precio mensual que pagará después, la fecha de la transferencia y el número de operación (opcional). Si el monto es cero no se piden datos de transferencia. Con la solicitud enviada, **Mi suscripción** dice "Pediste el plan Pro. Estamos confirmando tu pago" y no se puede pedir otra. Si se rechaza, muestra el motivo y se puede pedir de nuevo.

**Qué hace el superadmin.** La solicitud aparece en la página del gimnasio ("Pidió el plan Pro") y con la marca **Pidió Pro** en la lista de Gimnasios.

- **Confirmar:** revisa tu banco. Puedes ajustar el **monto recibido** y el **precio mensual del gimnasio** (parten con lo pedido y el precio del plan Pro; un precio distinto pide motivo). En una sola transacción se cambia el plan y el precio, se registra el pago y queda en la auditoría.
  - Si pagó la diferencia, el pago es de tipo **Cambio a plan Pro**: suma a los ingresos de la plataforma pero **no mueve la vigencia**.
  - Si estaba vencido o sin pagos, el pago es una mensualidad normal y sí extiende la vigencia.
  - Si el monto es cero (prueba, o un precio especial igual o mayor al del Pro), se cambia el plan sin registrar pago.
  - Si desde que pidió cambió la vigencia, el plan o el precio del gimnasio, la API responde 409 y no escribe nada: se rechaza y el gimnasio vuelve a pedir con el monto correcto.
- **Rechazar:** con un motivo que ve el gimnasio. No se registra ningún pago.
- **Anular** el pago de cambio de plan (solo si es el último, como cualquier pago) devuelve el plan y el precio anteriores. Si hay una mensualidad posterior, primero se anula esa.
- **Volver a Básico:** con **Editar suscripción**, cuando toque la siguiente mensualidad. No hay devolución de la diferencia y no se programa solo: si se cambia antes, el gimnasio pierde el Pro en ese momento.

## Términos de uso y aviso de privacidad

Diseño: [docs/superpowers/specs/2026-12-03-terminos-y-privacidad.md](docs/superpowers/specs/2026-12-03-terminos-y-privacidad.md). Versión vigente de los textos: `2026-12-27`, aprobada el 2026-12-27.

- **Quién presta el servicio:** el superadmin completa los datos del proveedor (nombre, RUT, domicilio y correo) en `/planes-comerciales` → _Quién presta el servicio_. Es un ajuste, sin redeploy y sin datos personales en el código. Mientras esté vacío, nadie debe aceptar nada.
- **Términos de uso y acuerdo de tratamiento de datos:** el administrador de cada gimnasio los acepta al entrar (`/aceptar-terminos`), una vez por versión. El staff, el entrenador, el superadmin y el soporte no quedan bloqueados, y el soporte no puede aceptar por el gimnasio. Queda registrado quién, cuándo y qué versión (`aceptaciones_terminos`) y en la auditoría.
- **Cambiar el texto:** edita `apps/admin/src/legal/` y sube `VERSION_TERMINOS` (`packages/shared/src/legal.ts`): todos los administradores vuelven a aceptar.
- **Aviso de privacidad de los socios:** público y por gimnasio en `/privacidad/<código del cartel>`, enlazado desde la página del cartel QR.

## Eliminar los datos de un socio (Ley 21.719)

Diseño: [docs/superpowers/specs/2026-12-03-eliminar-datos-socio.md](docs/superpowers/specs/2026-12-03-eliminar-datos-socio.md). Revisión legal aprobada el 2026-12-03 (el plazo de 7 días y la conservación de pagos).

- **Qué hace:** en la ficha del socio, el administrador pulsa _Eliminar datos del socio_ y escribe el RUT para confirmar (si está con RUT pendiente, escribe su nombre y apellido). Con pagos o ingresos el socio queda anonimizado ("Socio eliminado": su membresía termina y se pierden RUT, nombre, teléfono, correo y consentimientos); sin historial se borra del todo. Los pagos e ingresos se conservan sin identidad. También se limpian el RUT y el nombre de la auditoría y los textos libres (referencia de pago, motivos).
- **Papelera de 7 días:** los datos reales quedan en `socios_papelera`, una tabla que la aplicación no puede leer. Vencen a los 7 días menos 1 hora y se borran: lo hace la tarea de recordatorios y, cada hora, el propio servidor (por si la tarea no está encendida).
- **Restaurar un error (solo desarrolladores, dentro de los 7 días):** conéctate con la URL del rol de migraciones (en Render, la conexión externa de la base, con tu IP en la lista permitida) y ejecuta:

  ```sql
  SELECT id, gimnasio_id, socio_id, tipo, eliminado_en, purgar_en FROM socios_papelera ORDER BY eliminado_en DESC;
  SELECT restaurar_socio('<id de la papelera>');  -- 'restaurado', 'rut_ocupado' o 'no_existe'
  ```

  El socio vuelve con sus datos e **inactivo**; el administrador lo reactiva si corresponde. Los avisos que quedaron omitidos no se reabren.

- **Respaldos (Render, espacio de trabajo Hobby, confirmado 2026-12-03):** la recuperación continua guarda **3 días** (7 si algún día se pasa a Pro). No hay exportaciones manuales. Un dato eliminado puede seguir en los respaldos hasta unos **10 días** desde la solicitud (7 de papelera + 3 de respaldo). Reglas:
  - **Si haces una exportación o un `pg_dump` de producción, borra el archivo descargado apenas termines:** esa copia queda en tu equipo, fuera del control de la papelera (Render borra la suya a los 7 días).
  - **Si se restaura un respaldo (recuperación a un punto anterior), hay que repetir las eliminaciones hechas después de ese punto.** La restauración también devuelve la auditoría a esa fecha, así que ahí no quedará rastro: avisa a cada gimnasio, pídele la lista de socios que había eliminado desde entonces y repite cada una desde el panel (o con `SELECT eliminar_datos_socio('<id del socio>')` y el rol de migraciones) antes de reabrir el servicio. La papelera también vuelve a ese punto: lo que ya se había purgado reaparece y se vuelve a purgar a su hora.
- **Sin pantalla de papelera** para el administrador, a propósito.

## Borrado automático

COREXA borra sola los datos que ya cumplieron su plazo: lo hace la tarea de recordatorios al terminar
(a cualquier hora) y, cada hora, el propio servidor. No hay nada que encender. Diseño en
[2026-12-27-borrado-automatico-design.md](docs/superpowers/specs/2026-12-27-borrado-automatico-design.md).

| Qué                                         | Cuándo                                                                                | Qué pasa                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Socios eliminados (la papelera)             | a los 7 días                                                                          | Se borran sus datos reales ([Eliminar los datos de un socio](#eliminar-los-datos-de-un-socio-ley-21719)) |
| Envíos de "Actualiza tus datos" sin revisar | a los 30 días del último envío                                                        | Se borran                                                                                                |
| Correo del cobro automático                 | 90 días después de cancelado ese cobro, o de creada una inscripción que no se terminó | Se vacía; el resto queda                                                                                 |
| Sesiones, con su IP y navegador             | 6 meses después de creadas                                                            | Se borran, salvo las vigentes                                                                            |
| IP anotada en la bitácora                   | a los 6 meses                                                                         | Se quita; el registro queda                                                                              |
| Bitácora de acciones                        | a los 2 años                                                                          | Se borra, salvo las dos excepciones                                                                      |
| Cuentas del panel de un gimnasio cancelado  | 2 años después de cancelada su suscripción                                            | Se borran; de quien registró algo queda solo el nombre                                                   |

- **Las dos excepciones de la bitácora:** la activación del cobro automático
  (`cobro_automatico.activar`) y sus montos (`cobro_automatico.monto`) no se borran. No llevan nombres
  y el sistema los consulta: sin ellos un cobro podría volver a un precio anterior.
- **Los plazos** van escritos en la base (cambiarlos exige una migración) y la aplicación no
  puede borrar por su cuenta la bitácora, las sesiones ni las cuentas. Lo borrado no se recupera, salvo desde los respaldos mientras duren.
- **Cancelado pero con el acceso abierto:** si abres el acceso sin reactivar la suscripción, sus
  cuentas no se borran mientras siga abierto. Al volver a cerrarlo, los 2 años parten de nuevo desde
  ese día. Reactivar la suscripción anula el plazo.
- **En los registros** quedan cantidades, nunca de quiénes: `papelera_purgada`,
  `envios_datos_purgados`, `sesiones_purgadas` (sesiones borradas e IP quitadas), `auditoria_purgada`,
  `cuentas_purgadas` y `correos_cobro_purgados`. Si una purga falla, las demás siguen y queda su
  nombre con el tipo de error: la tarea anota `purga_fallida` y termina con código 1; el servidor, un
  error "no se pudo completar una purga".
- **Si falla el borrado de una cuenta,** las demás se borran igual y queda anotado cuántas fallaron y
  el código del error de la base, nunca de quién. La pasada siguiente lo intenta de nuevo.
- **Si se restaura un respaldo,** lo que ya había cumplido su plazo se vuelve a borrar solo. Lo que
  se borró a pedido después de ese punto (socios y cuentas del panel) hay que repetirlo a mano.

## Eliminar los datos de una cuenta del panel

Las cuentas del panel son las del equipo de cada gimnasio. El superadmin las elimina en la página del
gimnasio, en **Usuarios**, con **Eliminar sus datos**.

- **Quién lo pide:** la persona dueña de la cuenta.
- **Cómo saber que es ella:** escribe desde el correo de la cuenta, o lo confirma el administrador de
  su gimnasio. Guarda ese correo: sirve para repetir el borrado si se restaura un respaldo.
- **Si el gimnasio sigue abierto,** la cuenta tiene que estar desactivada: lo hace el administrador en
  _Usuarios_ → _Desactivar_. En un gimnasio cerrado el botón aparece en todas. Si quien lo pide es el
  único administrador de un gimnasio abierto, no puede desactivarse a sí mismo: desactívalo entrando
  con el acceso de soporte.
- **Plazo:** 30 días desde que llega la solicitud.
- **Qué se borra:** el correo (también de la bitácora), la clave, las sesiones, los enlaces para
  restablecer la clave, los avisos en sus aparatos, el último ingreso y la IP. **No se puede
  deshacer.**
- **Qué queda:** si no registró nada, nada. Si registró pagos u otras acciones, queda su nombre en
  ellas y en la lista se ve como "Datos eliminados". Su correo queda libre para una cuenta nueva.
- **Si era el único administrador,** el gimnasio queda sin administrador. Sus datos (nombre, teléfono,
  RUT) se pueden editar igual; para que alguien administre hay que crear otro en _Usuarios_ (con el
  acceso abierto).
- **Si se restaura un respaldo,** repite con el botón lo que borraste después de ese punto.
- **El correo de la solicitud** se guarda solo mientras existan respaldos anteriores al borrado
  (3 días).
- **No vuelvas la API a una versión anterior a `5422dbb`:** mostraría las cuentas eliminadas como si
  tuvieran correo.
- **Con las migraciones `20270101000000` y `20270101000100` aplicadas, no vuelvas a la API
  anterior:** falla al volver a marcar el correo de un socio que pidió la baja, y no conoce los
  avisos de refuerzo si ya hay alguno.

## Sitio corexa.cl (página de presentación)

Diseño: [docs/superpowers/specs/2026-12-03-pagina-corexa-cl.md](docs/superpowers/specs/2026-12-03-pagina-corexa-cl.md) y, para la escena 3D, [docs/superpowers/specs/2026-12-07-landing-3d.md](docs/superpowers/specs/2026-12-07-landing-3d.md); la estructura de venta actual, en [docs/superpowers/specs/2026-12-07-sitio-comercial.md](docs/superpowers/specs/2026-12-07-sitio-comercial.md). Una sola página para que un dueño de gimnasio escriba por WhatsApp o pida una demo.

- **Qué es:** HTML y CSS planos en `apps/sitio/publico/`, con una escena 3D (Three.js, en TypeScript en `apps/sitio/escena/`) que se compila con esbuild a `publico/js/escena/` (no se versiona) y se carga después de la página. Sin WebGL queda el fondo con degradado; con movimiento reducido no hay animaciones propias. No es parte del panel ni de la API. Unbounded e Inter van autohospedadas (la CSP no permite recursos de otros sitios) y los logotipos son los de `brand/`, sin tocar. El formulario "Solicitar una demo" no guarda nada: abre WhatsApp con el mensaje escrito (`WHATSAPP_NUMBER` en `publico/js/demo.js`).
- **La escena 3D:** acompaña el desplazamiento por la portada y los tres capítulos: la C de cubos, la planilla con deudas, las torres con su pasillo, la barra olímpica y de vuelta la C. Debajo vienen las secciones sólidas: el sistema en pestañas (`publico/js/navegacion.js`), la comparación con la planilla, seguridad, preguntas y el formulario. En `apps/sitio/escena/`: `inicio.ts` (lo único que carga con la página; decide dónde dibujar), `obrero.ts` (la escena en un hilo aparte, para no congelar la página), `pagina.ts` (escucha desplazamiento, tamaño y puntero), `ordenes.ts` (lo que la página le pide a la escena), `escena.ts` (renderizador y bucle), `recorrido.ts` (cámara y tiempos según la sección a la vista), `formas.ts` (dónde va cada cubo), `cubos.ts`, `ambiente.ts`, `gimnasio.ts` (barra y discos; ahí se reemplaza por un `.glb`) y `calidad.ts` (en celular dibuja menos). Se detiene con la pestaña oculta o fuera de los capítulos.
- **Velocidad (Lighthouse en celular, 2026-12-07, en local con compresión y tarjeta gráfica de computador):** 99 de rendimiento (0 ms de bloqueo) y 100 en accesibilidad, buenas prácticas y SEO; la meta es sobre 85. Ya publicada, en `corexa.cl`: 95. Depende de dos cosas que conviene no deshacer: no crear un contexto WebGL en el hilo de la página solo para ver si hay 3D (costaba unos 400 ms) y dibujar en un hilo aparte. Sin `OffscreenCanvas` (por ejemplo, Safari anterior al 17) la escena se dibuja en el hilo de la página y la carga se siente más pesada.
- **Revisarlo en el computador:** `pnpm --filter @corexa/sitio vista` y abrir `http://localhost:4321` (usa las cabeceras de `_headers`). Pruebas: `pnpm --filter @corexa/sitio test`.
- **Dónde vive:** un Worker de solo archivos estáticos (`corexa-sitio`) en Cloudflare, publicado con la CLI `cf` en `corexa.cl` y `www.corexa.cl`. `www` redirige con 301 a `corexa.cl` mediante una regla de la zona (`http_request_dynamic_redirect`); Cloudflare no acepta URLs absolutas en `_redirects`.
- **Páginas legales:** `/privacidad`, `/terminos` y `/eliminar-datos` se generan al construir (no se versionan) desde `apps/sitio/legal/textos.ts`; los términos se importan de `apps/admin/src/legal/`, los mismos que se aceptan en el panel. El nombre de quien presta el servicio y el correo de contacto van en `SITIO_PROVEEDOR` y `SITIO_CORREO`, nunca en el repositorio; sin ellos se compila con marcadores y sin indexar, y **publicar el sitio ahora los exige**. La versión de los términos sale del paquete compartido, que `publicar` compila primero.
- **Publicar un cambio:** edita los archivos y ejecuta `pnpm --filter @corexa/sitio publicar` (compila la escena y las páginas legales y hace `cf deploy publico`; sin compilar, la página se publicaría sin 3D). La configuración (nombre, dominios) está en `apps/sitio/cloudflare.config.ts`. Renderizar de nuevo `img/compartir.png` (la imagen al compartir por WhatsApp) solo hace falta si cambia el titular.
- **Capturas:** son del panel real con el gimnasio ficticio "Gimnasio Demo Norte" del seed, en escritorio y celular. Nunca uses datos de un gimnasio real.
- **Contacto:** botón de WhatsApp flotante, formulario de demo, enlace en las preguntas y botón en el cierre, al +56 9 3774 2898 con el mensaje ya escrito. El flotante se esconde mientras se ve el botón "Solicitar una demo", para no taparlo. **Aún no hay agenda:** cuando exista el enlace, agrega el botón donde dice `AGENDA` en `index.html`.
- **Qué se afirma:** solo lo que el sistema hace hoy. No se promete WhatsApp automático ni app para socios. El cobro automático y las funciones que se encienden a pedido dicen que se activan al pedirlas. Los precios están en la sección "Precios" y en la pregunta "¿Cuánto cuesta?": se cambian en los dos lugares. Gimnasio Cosmos aparece con su permiso y solo con hechos.

## Seguridad de dependencias

- **Dependabot** (alertas y actualizaciones de seguridad) está activo en el repositorio: GitHub avisa y abre
  un pull request cuando una librería que usamos tiene una falla conocida. No hay actualizaciones de versión
  automáticas, para no llenar el repositorio de pull requests.
- **`pnpm audit --audit-level=high`** corre en cada pull request y cada lunes
  (`.github/workflows/auditoria.yml`). Solo falla con avisos altos o críticos; no corre en los push a
  `main`, para que un aviso ajeno al cambio no frene un despliegue.
- **Correcciones forzadas** (`overrides` en `pnpm-workspace.yaml`): librerías que llegan por eslint, Expo y
  Prisma. Se quitan cuando la librería que las trae ya incluya la versión corregida.
- `minimatch` (herramientas de desarrollo) está fija en una versión exacta de la línea 11. eslint ya la usa;
  Expo pide la 10, que no tiene arreglo. Para subirla: cambiar la versión en `overrides`, correr el lint y
  comprobar que la huella de Expo (`@expo/fingerprint` sobre `apps/socios`) no cambia.
  `.github/dependabot.yml` la ignora porque el trabajo de Dependabot fallaba al querer subirla; el mismo
  archivo deja apagadas las actualizaciones de versión (`open-pull-requests-limit: 0`).
- **CodeQL** (análisis de código de GitHub) está configurado con su ajuste por defecto, y SonarCloud sigue
  en cada pull request. Se complementan.

## Panel

Next.js (App Router), sin datos en el servidor: el access token vive en memoria del navegador y la sesión se recupera con la cookie al abrir la página. Los design tokens están en [apps/admin/src/app/globals.css](apps/admin/src/app/globals.css) y los componentes base en [apps/admin/src/components/ui](apps/admin/src/components/ui). Los formularios validan con los mismos esquemas de `packages/shared` que la API.

Pendiente: los logotipos oficiales (`brand/*.svg`) no están en el repositorio. Por ahora la marca se muestra en texto, y el manifest de la PWA no tiene íconos, así que no se puede instalar.

## Variables de entorno

Todas están documentadas en [.env.example](.env.example). La API las valida al iniciar: si falta una obligatoria o tiene un valor inválido, muestra cuál es y no arranca.

## Despliegue (demo en Render)

COREXA vive en `https://app.corexa.cl` (panel) y `https://api.corexa.cl` (API), en el plan gratis de Render, y se describe entera en [render.yaml](render.yaml): una base PostgreSQL 18 (`corexa-demo-db`) y dos Web Services (`corexa-api` y `corexa-admin`), todo en la región `virginia`.

**Primera vez:**

1. En Render, **New → Blueprint**, elegir el repositorio `LSJ-tech/corexa`, ponerle un nombre (por ejemplo `corexa-demo`) y escribir el correo del superadmin cuando Render pida `SUPERADMIN_EMAIL`.
2. Crear en Cloudflare (zona `corexa.cl`, modo DNS only) dos CNAME: `app` hacia el host `onrender.com` de `corexa-admin`, y `api` hacia el de `corexa-api`. Render emite los certificados. El panel y la API deben quedar bajo el mismo dominio (`corexa.cl`): la cookie de sesión es `SameSite=Strict`.
3. Entrar en `https://app.corexa.cl` con ese correo y la contraseña de `SUPERADMIN_PASSWORD_INICIAL` (Render → `corexa-api` → Environment). La ERP obliga a cambiarla. Después, desde el panel: crear cada gimnasio con su administrador; el administrador crea planes, socios y staff.

**Qué pasa en cada arranque de la API** ([apps/api/scripts/render/arrancar.sh](apps/api/scripts/render/arrancar.sh)):

1. Con el usuario dueño que crea Render (`DATABASE_MIGRATION_URL`), se crean o actualizan el grupo `corexa_aplicacion` y el rol `corexa_app`, sujeto a RLS, con la clave `DATABASE_APP_PASSWORD`. Si ese usuario no tiene `CREATEROLE`, o si `corexa_app` ya existe con privilegios peligrosos, el arranque se detiene.
2. `prisma migrate deploy`.
3. Si no hay ningún superadmin, se crea uno con `SUPERADMIN_EMAIL` y `SUPERADMIN_PASSWORD_INICIAL`, con cambio de contraseña obligatorio. Si ya existe, no se toca.
4. El servidor reemplaza al script (`exec`, con `NODE_ENV=production`) y se conecta como `corexa_app`: si falta `DATABASE_URL`, la arma desde la URL de migraciones. Apenas lee la configuración, borra de su entorno la URL del dueño y las claves de arranque. Igual que en local, se niega a arrancar si su rol puede saltarse RLS.

**Despliegues siguientes:** automáticos con cada push a `main`, solo cuando el CI queda en verde (`autoDeployTrigger: checksPass`). La API se vuelve a desplegar solo con cambios en `apps/api` o `packages`, y el panel solo con cambios en `apps/admin` o `packages`.

**Mensajería:** WhatsApp apagado y [tarea de recordatorios](#tarea-de-recordatorios) sin activar. El correo transaccional (bienvenida, recuperación de contraseña) sale por Resend una vez [configurado](#configurar-resend-correo).

**Planes de pago (desde el 2026-12-02):** base `0.1c-256mb` con disco de 1 GB y servicios `0.5c-512mb`,
contratados en el panel de Render y copiados en [render.yaml](render.yaml) con los mismos nombres. Cambiar
un plan se hace en ambos lugares, o la próxima sincronización del Blueprint lo devuelve al del archivo.

- **Respaldos:** recuperación a un instante de los últimos 3 días (7 con un espacio Pro) y exportaciones
  completas desde Render → base de datos → Recovery, que se guardan al menos 7 días. Conviene exportar
  una vez por semana y guardar el archivo en un lugar privado: tiene datos personales de los socios.
- **Restaurar crea una base nueva**, no pisa la actual: después hay que apuntar la API a ella.
- Los servicios ya no se duermen.
- Roles y migraciones siguen corriendo en el contenedor del servidor, sin paso previo al despliegue (el
  servidor borra la URL del dueño de su `process.env` al arrancar, pero eso no protege ante una
  ejecución remota de código). Mover esa preparación a un `preDeployCommand` queda pendiente.
- La base no acepta conexiones desde internet (`ipAllowList: []`).

## Decisiones técnicas de esta etapa

- **TypeScript 6.0**, no 7: typescript-eslint todavía solo soporta TypeScript menor a 6.1.
- **ESLint 10 y eslint-plugin-react 7.37:** el plugin falla al autodetectar la versión de React en ESLint 10. La configuración compartida le pasa la versión instalada en cada app ([packages/config-eslint/react.js](packages/config-eslint/react.js)). pnpm avisa que algunos plugins de Next y Expo no declaran soporte para ESLint 10; el lint corre completo sin errores.
- **Paquetes recién publicados:** pnpm 12 rechaza por defecto los paquetes publicados hace muy poco, como protección ante paquetes comprometidos. No se agregan excepciones: se usa la versión anterior ya madura (por ejemplo, Expo 58.0.26 en vez de 58.1.0).
- **Scripts de instalación:** pnpm solo ejecuta los de los paquetes listados en `allowBuilds` (`pnpm-workspace.yaml`).
- **CI:** las acciones de GitHub están fijadas por SHA de commit.

## Solución de problemas

- **`pnpm` no existe:** ejecuta `corepack enable` con Node 24 activo.
- **En Render la construcción falla con `ENOENT … realpath '/opt/render/.corepack-bin/…'`:** la caché guardó enlaces a una versión anterior de Node. El `buildCommand` ya borra esa carpeta antes de crearla; si vuelve a pasar, despliega con **Clear build cache & deploy**.
- **El puerto 5432 está ocupado:** es esperable si tienes PostgreSQL instalado en Windows. El contenedor usa el 5433 (`POSTGRES_PORT` en `.env`).
- **`ERR_PNPM_IGNORED_BUILDS` al instalar:** un paquete nuevo quiere ejecutar un script de instalación. Revisa qué es y, si corresponde, apruébalo con `pnpm approve-builds <paquete>`.
- **"Prisma Migrate detected that it was invoked by…" al correr los tests:** Prisma bloquea `migrate reset` cuando lo ejecuta un agente de IA. Si lo corres tú desde la terminal no aparece. Para un agente, la persona debe autorizarlo explícitamente (variable `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`).
- **`permission denied for schema public`:** faltan los permisos de la aplicación. Ejecuta `pnpm db:migrate` (la migración `uso_del_esquema` los concede).
- **El panel dice "No pudimos conectar con el servidor" y nada escucha en el puerto 4000:** la API no arrancó. Revisa la salida de `@corexa/api:dev`. Por eso el script `dev` de la API usa `node --watch --import tsx` y no `tsx watch`: en Windows, `tsx watch` deja una lectura pendiente sobre la entrada estándar y el cliente de Prisma (`import * as process from 'node:process'`) se queda bloqueado al tocar ese mismo pipe, sin mostrar ningún error. Pasa con `pnpm dev` (turbo) y con cualquier terminal que entregue la entrada como pipe.
