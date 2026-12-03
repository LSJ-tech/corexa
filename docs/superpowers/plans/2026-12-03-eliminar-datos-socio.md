# Eliminar los datos de un socio — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el administrador elimine los datos personales de un socio desde su ficha (Ley 21.719), con una papelera de 7 días que solo los desarrolladores pueden restaurar.

**Architecture:** Toda la lógica vive en funciones `SECURITY DEFINER` de PostgreSQL (la aplicación no tiene permiso de borrado ni de lectura de la papelera), como `eliminar_gimnasio_vacio()` y `guardar_bloqueo_ingreso()`. La API valida el permiso y la confirmación con el RUT, llama a la función dentro de `enContexto` y audita. El socio se anonimiza al instante y sus datos reales pasan a `socios_papelera`; si no tiene pagos ni ingresos se borra de verdad.

**Tech Stack:** PostgreSQL 18 + Prisma 7 (migración SQL a mano), Fastify + Zod, Next.js, Vitest (integración contra PostgreSQL real), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-03-eliminar-datos-socio.md`

## Global Constraints

- Rama `eliminar-datos-socio`; `main` es producción. Commit solo con el OK del usuario en cada etapa (regla de COREXA); publicar a `main` también necesita su OK.
- La aplicación (`corexa_aplicacion`) no puede leer ni escribir `socios_papelera` ni ejecutar `restaurar_socio`; solo `eliminar_datos_socio` y `purgar_papelera_socios`.
- Solo rol `admin` (permiso nuevo); el gimnasio sale del contexto, nunca del body. Aislamiento entre gimnasios en cada función.
- Papelera: 7 días (`purgar_en = now() + interval '7 days'`).
- La auditoría y los mensajes de error no llevan datos personales; todo texto de interfaz en español de Chile.
- Datos de prueba siempre ficticios. No tocar los textos de términos ni `VERSION_TERMINOS` sin permiso del usuario.
- El socio eliminado queda `activo = false`, sin consentimientos, con QR regenerado y nombre "Socio" / apellido "eliminado".

## Review Focus

- Staff y administrador de **otro gimnasio** intentan eliminar: 403 y 404, y nada cambia (Task 3).
- RUT de confirmación incorrecto o con otro formato (puntos, minúsculas): se normaliza; si no coincide, 400 y nada cambia (Task 3).
- Dos eliminaciones simultáneas del mismo socio: una sola vale, la otra recibe `ya_eliminado`, y la papelera tiene una fila (Task 2).
- Avisos pendientes del socio no se envían nunca después de eliminarlo (Task 2).
- La misma persona se vuelve a inscribir con su RUT real, y el RUT de reemplazo no choca con uno válido (Task 2).
- El RUT y el nombre no quedan en la auditoría ni en los textos libres (Task 2).
- Un socio eliminado no aparece en listas, exportaciones ni totales de socios, y su ficha da 404 (Task 3).

---

### Task 1: Permiso, acción de auditoría y esquemas compartidos

**Files:**
- Modify: `packages/shared/src/permisos.ts`, `packages/shared/src/permisos.test.ts`
- Modify: `packages/shared/src/auditoria.ts`
- Modify: `packages/shared/src/esquemas/gestion.ts` (junto a `esquemaCrearSocio`)

**Interfaces:**
- Produces: permiso `'socios.eliminar_datos': ['admin']`; `ACCIONES_AUDITORIA.SOCIO_DATOS_ELIMINAR = 'socio.datos_eliminados'`, `SOCIO_PAPELERA_PURGAR = 'socio.papelera_purgada'`, `SOCIO_RESTAURAR = 'socio.restaurado'`; `esquemaEliminarDatosSocio = z.object({ rut: z.string().min(1).max(20) })` y `esquemaResultadoEliminarDatos = z.object({ resultado: z.enum(['borrado', 'anonimizado']) })`, con sus tipos exportados.

- [ ] **Step 1: Test.** En `permisos.test.ts`, agregar `'socios.eliminar_datos': { admin: true, staff: false }` a la tabla esperada y `expect(tienePermiso('superadmin', 'socios.eliminar_datos')).toBe(false)`.
- [ ] **Step 2:** `pnpm --filter @corexa/shared test` → FAIL (permiso inexistente).
- [ ] **Step 3:** Agregar el permiso, las tres acciones y los dos esquemas (el RUT del body se normaliza en la API, no aquí).
- [ ] **Step 4:** `pnpm --filter @corexa/shared test` y `pnpm typecheck` → PASS.
- [ ] **Step 5:** Mostrar archivos al usuario y commit `feat(socios): permiso y esquemas para eliminar los datos de un socio`.

### Task 2: Migración y funciones de base de datos

**Files:**
- Create: `apps/api/prisma/migrations/20261207000000_eliminar_datos_socio/migration.sql`
- Modify: `apps/api/prisma/schema.prisma` (`Socio.eliminadoEn DateTime? @map("eliminado_en") @db.Timestamptz(6)`; la tabla `socios_papelera` no se modela en Prisma, solo en SQL)
- Create: `apps/api/tests/integracion/gestion/socios-eliminar-datos-bd.test.ts`

**Interfaces:**
- Produces (SQL):
  - `eliminar_datos_socio(p_socio uuid) RETURNS text` → `'borrado' | 'anonimizado' | 'ya_eliminado' | 'no_existe'`. `SECURITY DEFINER`, `search_path = pg_catalog, public`, actúa solo sobre el gimnasio de `app_gimnasio_id()`; `EXECUTE` para `corexa_aplicacion`.
  - `purgar_papelera_socios() RETURNS integer` (cantidad purgada), `EXECUTE` para `corexa_aplicacion`.
  - `restaurar_socio(p_papelera uuid) RETURNS text` (`'restaurado' | 'no_existe' | 'rut_ocupado'`), **sin** `EXECUTE` para `corexa_aplicacion` (solo el rol de migraciones).
  - Tabla `socios_papelera(id uuid uuidv7 PK, gimnasio_id, socio_id, tipo text CHECK in ('borrado','anonimizado'), socio jsonb, membresias jsonb, recordatorios jsonb, redactados jsonb, eliminado_en, purgar_en)`; RLS activa, **sin** políticas ni `GRANT` para `corexa_aplicacion`.

- [ ] **Step 1: Escribir los tests** (usar `conectarComoMigrador`, `crearGimnasioCompleto`/fábricas, y `enContexto` para llamar las funciones como la app; crear pagos y asistencias con `migrador.prisma`):
  - `anonimiza con historial`: socio con membresía y un pago → resultado `'anonimizado'`; la fila queda con nombre `Socio`, apellido `eliminado`, `email` nulo, `fecha_nacimiento` nula, consentimientos en `false`/nulos, `activo=false`, `eliminado_en` no nulo, `codigo_acceso` distinto del anterior; el pago sigue existiendo; hay una fila en `socios_papelera` con tipo `anonimizado` y el RUT real dentro de `socio`.
  - `borra del todo sin historial`: socio con membresía y un aviso, sin pagos ni asistencias → `'borrado'`; no queda fila en `socios`, `membresias` ni `recordatorios` de ese socio; la papelera guarda `socio`, `membresias` y `recordatorios`.
  - `RUT de reemplazo`: cumple `^[1-9][0-9]{0,7}-[0-9K]$`, es único, y su dígito verificador es incorrecto (`esRutValido` de `@corexa/shared` da `false`). Dos socios anonimizados en el mismo gimnasio no chocan. Después de eliminar, `crearSocio` con el RUT real original en el mismo gimnasio funciona.
  - `avisos pendientes`: un `Recordatorio` pendiente queda `omitido` con `motivo_omision = 'socio eliminado'`.
  - `textos libres`: tras anonimizar, `pagos.referencia`, `membresias.motivo_precio_especial`, `membresias.motivo_congelamiento`, `pagos.motivo_anulacion`, `asistencias.motivo_anulacion` y `recordatorios.error` de ese socio valen `'(eliminado)'` (o `NULL` en `error`) cuando antes tenían texto, y la fila de `socios_papelera.redactados` conserva los valores originales.
  - `auditoría`: crear al socio por la API genera un `socio.crear` con su RUT y nombre; después de eliminar, `JSON.stringify` de todas las filas de `auditoria` del gimnasio no contiene ni el RUT ni el nombre; las filas siguen existiendo (`datos = {"redactado": true}` para `entidad = 'socio'` y ese `entidad_id`). `importaciones.detalle_errores` que contenga el RUT normalizado queda con `ELIMINADO` en su lugar.
  - `aislamiento`: llamar con el contexto del gimnasio A sobre un socio del B devuelve `'no_existe'` y nada cambia.
  - `ya eliminado` y `concurrencia`: la segunda llamada devuelve `'ya_eliminado'`; dos llamadas simultáneas con `Promise.all` dan un `anonimizado` y un `ya_eliminado`, y una sola fila en la papelera.
  - `papelera inaccesible`: con `enContexto` (rol de la app), `SELECT * FROM socios_papelera` y `SELECT restaurar_socio(...)` fallan por permiso.
  - `purga`: una fila con `purgar_en` pasado se borra y devuelve 1 y deja una auditoría `socio.papelera_purgada` con solo `socioId`; una vigente no se toca.
  - `restaurar` (con `migrador`): el socio anonimizado vuelve con sus datos originales, los textos libres y la auditoría redactados vuelven a su valor, el socio queda `activo=false` y sin `eliminado_en`; el caso `borrado` reinserta socio, membresías y recordatorios; con el RUT ocupado devuelve `'rut_ocupado'`; deja auditoría `socio.restaurado`; la fila de papelera desaparece.
- [ ] **Step 2:** `pnpm --filter @corexa/api test:integracion -- socios-eliminar-datos-bd` → FAIL (funciones inexistentes).
- [ ] **Step 3: Escribir la migración** siguiendo el estilo de `20261205000000_bloquear_ingreso_con_deuda` y `20261127001000_eliminar_gimnasio`. Decisiones ya tomadas:
  - `eliminar_datos_socio` bloquea el socio con `FOR UPDATE` (así se serializan las llamadas simultáneas) y filtra siempre por `gimnasio_id = app_gimnasio_id()`.
  - Hay historial si existe algún `pagos` (por membresía del socio) o `asistencias` del socio; con historial anonimiza, sin historial borra `recordatorios`, `membresias` y `socios`.
  - RUT de reemplazo: `'9' || lpad(nextval('socios_rut_eliminado_seq')::text, 7, '0') || '-' || <dígito verificador deliberadamente incorrecto>` (calcular el correcto con el módulo 11 en una función auxiliar interna y tomar el siguiente dígito).
  - Los textos libres se vacían con una función auxiliar interna que recibe tabla, columna e ids y agrega al jsonb `redactados` entradas `{t, id, c, v}`; `restaurar_socio` las vuelve a aplicar. Incluye las filas de `auditoria` de `entidad = 'socio'` y ese id (`datos` → `{"redactado": true}`), y reemplaza el RUT normalizado dentro de `importaciones.detalle_errores` del gimnasio.
  - `purgar_papelera_socios` corre sin contexto de gimnasio (la usa la tarea y el servidor) y solo borra filas vencidas; no devuelve datos.
  - Crear la secuencia, `ENABLE ROW LEVEL SECURITY` en la papelera, `REVOKE ALL ... FROM PUBLIC` en las tres funciones y los `GRANT EXECUTE` indicados arriba.
- [ ] **Step 4:** `pnpm --filter @corexa/api db:migrate` sobre una base de prueba nueva, luego el test del Step 2 → PASS. Correr también `pnpm --filter @corexa/api db:drift` (sin diferencias) y las pruebas de seguridad de roles ya existentes.
- [ ] **Step 5:** Mostrar archivos y commit `feat(socios): funciones de base de datos para eliminar datos con papelera`.

### Task 3: Ruta de la API, filtros y ficha

**Files:**
- Create: `apps/api/src/modules/socios/eliminar-datos.ts`
- Modify: `apps/api/src/modules/socios/rutas.ts` (registrar la ruta)
- Modify: `apps/api/src/modules/socios/consultas.ts`, `apps/api/src/modules/socios/detalle.ts`, `apps/api/src/modules/exportaciones/*` y `apps/api/src/modules/dashboard/consultas.ts` (excluir `eliminado_en IS NOT NULL` de listas, exportación de socios, totales y conteo de inactivos)
- Modify: `apps/api/src/modules/importaciones/validar.ts` solo si compara contra RUT existentes (no debe tropezar con el RUT de reemplazo)
- Test: `apps/api/tests/integracion/gestion/socios-eliminar-datos.test.ts`

**Interfaces:**
- Consumes: Task 1 (permiso, acción, esquemas) y Task 2 (`eliminar_datos_socio`).
- Produces: `POST /v1/socios/:id/eliminar-datos`, body `{ rut: string }`, respuesta 200 `{ resultado: 'borrado' | 'anonimizado' }`; `eliminarDatosDeSocio(tx: ClienteTx, p: { socioId: string; rutConfirmado: string; gimnasioId: string; usuarioId: string }): Promise<'borrado' | 'anonimizado'>`.

- [ ] **Step 1: Tests** (con `crearAppDePrueba`, `login`, `conToken`):
  - Admin elimina a un socio con pago → 200 `anonimizado`; después `GET /v1/socios/:id` da 404 y `GET /v1/socios` (con `activo=todos`) no lo incluye; las listas de pagos y de asistencia muestran `Socio eliminado`; el total de socios inactivos del dashboard no lo cuenta; el Excel de socios no lo incluye.
  - Sin historial → 200 `borrado`.
  - RUT de confirmación con puntos y minúsculas (`12.345.678-k` para `12345678-K`) se acepta; uno distinto → 400 con mensaje "El RUT no coincide con el del socio." y el socio queda intacto.
  - Staff → 403; admin de otro gimnasio → 404; sin sesión → 401; socio ya eliminado → 404.
  - La auditoría tiene `socio.datos_eliminados` con `{ tipo, socioId }` y sin RUT ni nombre; el usuario y el gimnasio son los del contexto.
  - Con acceso de soporte (usuario `soporte_de`) también funciona y queda auditado.
- [ ] **Step 2:** correr el test → FAIL.
- [ ] **Step 3:** Implementar `eliminarDatosDeSocio` (leer el socio por `tx.socio.findUnique`, comparar `normalizarRut` de `@corexa/shared` con el guardado, llamar a la función con `tx.$queryRaw`, mapear `no_existe`/`ya_eliminado` a `noEncontrado`, y registrar la auditoría después de la función). Ruta con `requierePermiso('socios.eliminar_datos')`, esquema de respuesta y `enContexto`. Aplicar el filtro de eliminados en cada consulta listada arriba y hacer que `detalleDeSocio` devuelva `null` para un socio eliminado.
- [ ] **Step 4:** correr el test → PASS; correr `pnpm --filter @corexa/api test:integracion` completo (los tests de listas, exportaciones, dashboard y morosos existentes deben seguir en verde).
- [ ] **Step 5:** Mostrar archivos y commit `feat(socios): ruta para eliminar los datos de un socio`.

### Task 4: Purga automática

**Files:**
- Modify: `apps/api/src/lib/db/sin-contexto.ts` (agregar `purgarPapeleraSocios`)
- Create: `apps/api/src/modules/socios/purga.ts`
- Modify: `apps/api/src/jobs/recordatorios.ts`
- Modify: `apps/api/src/server.ts`
- Test: `apps/api/tests/integracion/gestion/socios-papelera-purga.test.ts`

**Interfaces:**
- Consumes: `purgar_papelera_socios()` (Task 2).
- Produces: `purgarPapeleraSocios(prisma: PrismaClient): Promise<number>` y, en `apps/api/src/modules/socios/purga.ts`, `purgarYRegistrar(prisma: PrismaClient, registrar: Registrar): Promise<number>` (llama a la anterior y registra `{ evento: 'papelera_purgada', cantidad }`); la tarea y el servidor usan esta.

- [ ] **Step 1: Tests:** `purgarPapeleraSocios` borra solo lo vencido y devuelve la cantidad; la tarea (`ejecutarRecordatorios` ya probado; llamar a la nueva función extraída `purgarYRegistrar(prisma, registrar)` desde el test) registra el evento `papelera_purgada` con la cantidad.
- [ ] **Step 2:** correr → FAIL.
- [ ] **Step 3:** Implementar. La tarea llama a la purga **después** de los recordatorios y en su propio `try`, para que una falla no tape la otra. Como el Cron Job aún no está encendido, el servidor también purga al arrancar y cada 6 horas (`setInterval` con `unref()`, errores al log, sin tumbar el proceso).
- [ ] **Step 4:** correr → PASS; `pnpm lint` y `pnpm typecheck`.
- [ ] **Step 5:** Mostrar archivos y commit `feat(socios): purga automática de la papelera a los 7 días`.

### Task 5: Panel (botón, confirmación y flujo completo)

**Files:**
- Modify: `apps/admin/src/app/(panel)/socios/[id]/page.tsx` (botón y modal junto al de desactivar, mismo patrón de modal de confirmación y `useState`)
- Create: `apps/admin/src/components/socios/eliminar-datos.tsx` (el modal, para no agrandar la página)
- Create: `apps/admin/e2e/eliminar-datos-socio.spec.ts`
- Modify: `apps/admin/src/services/` (la función de cliente `eliminarDatosDeSocio(id: string, rut: string)` junto a las de socios)

**Interfaces:**
- Consumes: `POST /v1/socios/:id/eliminar-datos` (Task 3), `tienePermiso(rol, 'socios.eliminar_datos')`.

- [ ] **Step 1: E2E** (patrón de `ingreso-con-deuda.spec.ts`, escritorio y celular): el administrador abre la ficha de un socio, pulsa "Eliminar datos del socio", el botón de confirmar está deshabilitado hasta escribir el RUT correcto, confirma, vuelve a Socios con un aviso "Datos eliminados" y el socio ya no aparece; el staff no ve el botón; el texto del modal dice que los pagos se conservan sin identidad y que, si fue un error, hay que avisar dentro de 7 días.
- [ ] **Step 2:** `pnpm test:e2e -- eliminar-datos-socio` → FAIL.
- [ ] **Step 3:** Implementar el modal (botón rojo, campo de RUT con el RUT del socio como ayuda de formato, estado de carga, error visible, foco al abrir y al cerrar, accesible con teclado) y mostrar el botón solo con el permiso y si el socio no está eliminado.
- [ ] **Step 4:** el E2E pasa en escritorio y celular, dos veces seguidas; `pnpm lint`, `pnpm typecheck` y `pnpm build`.
- [ ] **Step 5:** Mostrar archivos y commit `feat(admin): botón para eliminar los datos de un socio`.

### Task 6: Textos, documentación y cierre

**Files:**
- Modify: `apps/admin/src/legal/aviso-privacidad.ts` (sección "Cuánto tiempo": agregar que al eliminar los datos se guardan hasta 7 días solo para deshacer errores y que los registros de pago se conservan sin identidad). No se modifican los términos ni `VERSION_TERMINOS`.
- Modify: `README.md` (sección nueva "Eliminar los datos de un socio": qué hace, la papelera de 7 días y el procedimiento de restauración con el rol de migraciones: `SELECT restaurar_socio('<id de papelera>')`, cómo encontrar el id sin leer datos personales, y la advertencia de los respaldos de Render)
- Modify: `CLAUDE.md` solo la sección "Estado del proyecto"; `docs/superpowers/specs/2026-12-03-eliminar-datos-socio.md` (agregar "Resuelto al construir")

- [ ] **Step 1:** Si existe un test del texto del aviso, actualizarlo; correr `pnpm --filter @corexa/admin test` si aplica.
- [ ] **Step 2:** Escribir los textos y la documentación.
- [ ] **Step 3: Verificación completa** (invocar `superpowers:verification-before-completion`): `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm test:integracion` (migraciones desde cero), E2E de la ficha y de socios, `pnpm --filter @corexa/api db:drift`, y el formato (`pnpm format:check`).
- [ ] **Step 4:** Probar una eliminación real en local con datos ficticios y una restauración con `restaurar_socio`.
- [ ] **Step 5:** Mostrar el resumen al usuario y pedir el OK para el commit final, el PR a `main` y la publicación (migración antes que el panel, como en publicaciones anteriores).

---

## Decisiones tomadas al planear

- **La auditoría también guardaba datos personales** (`socio.crear` guarda RUT y nombre; `socio.editar` guarda antes y después). No era lo que suponía el diseño: la función los redacta (sin borrar la fila) y la restauración los devuelve.
- **El socio queda marcado con `socios.eliminado_en`**; las listas lo excluyen. No hay riesgo de fuga porque ya no tiene datos personales; el filtro solo evita ruido.
- **Textos libres redactados:** referencia de pagos, motivos de precio especial, congelamiento y anulaciones, y errores de avisos. Se conservan los montos, medios y fechas.
- **Purga doble:** la tarea de recordatorios (como se aprobó) y un temporizador del servidor, porque el Cron Job todavía no está encendido y los datos no pueden quedar más de 7 días.
- **El RUT de reemplazo** tiene dígito verificador incorrecto a propósito, para que nunca coincida con el RUT válido de otra persona.
- **Sin pantalla de papelera** y sin cambios en los términos (el usuario decide con su esposa si se sube `VERSION_TERMINOS`).
