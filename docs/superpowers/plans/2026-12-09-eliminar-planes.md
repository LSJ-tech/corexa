# Eliminar planes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el administrador y el staff puedan eliminar un plan que nunca tuvo membresías, y que los planes desactivados pasen a una sección plegable.

**Architecture:** Una función SQL `eliminar_plan_sin_membresias()` (SECURITY DEFINER, mismo patrón que `eliminar_usuario_sin_actividad()`) es el único borrado: la llave RESTRICT de `membresias` decide si hubo uso. Un servicio `eliminarPlan` la llama y deja la auditoría; una ruta `DELETE /v1/planes/:id` la expone; el panel suma el botón con confirmación y la sección "Desactivados".

**Tech Stack:** Fastify + Prisma 7 + Postgres 18 (RLS), Vitest (integración), Next.js 16 / React (panel), Playwright (E2E), pnpm, Node 24 (fnm).

**Spec:** `docs/superpowers/specs/2026-12-09-eliminar-planes-design.md`

## Global Constraints

- La aplicación no recibe DELETE sobre tablas de negocio: el borrado solo ocurre dentro de la función SQL.
- Solo se elimina un plan **sin ninguna membresía, en cualquier estado** (también las terminadas).
- Permiso: `planes.gestionar` (admin y staff). El entrenador no.
- Textos de interfaz y errores en español de Chile, con el tono de los existentes.
- Auditoría: acción nueva `plan.eliminar`; los `datos` llevan solo nombre y precio del plan.
- Es producción (`main` llega a los clientes): trabajar en la rama `eliminar-planes` creada desde `origin/main` (hoy el repo está en `nombres-title`, ya fusionada), abrir PR, CI y SonarCloud en verde antes de fusionar.
- **No hacer commit, push ni publicar sin el OK del usuario** (regla del repo). Los pasos "Commit" quedan pendientes de ese OK.
- Los tests de integración resetean `corexa_test` y Prisma exige `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION` con el texto exacto del usuario en esta sesión: preguntarlo con AskUserQuestion. No lanzar dos suites a la vez sobre la misma base.
- Shell: `export PATH="/c/Users/logan/AppData/Roaming/fnm/node-versions/v24.22.3/installation:$PATH"`; Docker Desktop debe estar arriba (`docker compose up -d`).

## Review Focus

1. Plan de **otro gimnasio**: responde 404 y no se borra (Task 1 y 2).
2. Plan con **solo una membresía terminada**: 409 y sigue existiendo (Task 1).
3. **Eliminar dos veces** el mismo plan: la segunda da 404, no 500 (Task 2).
4. Una **solicitud pendiente `editar_plan`** sobre el plan eliminado se cierra como `no_aplicable` al aprobarla, sin error (Task 2).
5. **Entrenador** recibe 403 y el plan sigue (Task 2).

---

### Task 1: Función SQL, servicio y auditoría

**Files:**
- Create: `apps/api/prisma/migrations/20261217000000_eliminar_plan_sin_membresias/migration.sql`
- Modify: `packages/shared/src/auditoria.ts` (agregar `PLAN_ELIMINAR: 'plan.eliminar'` junto a `PLAN_EDITAR`)
- Modify: `apps/api/src/modules/planes/servicio.ts` (agregar `eliminarPlan` y `MENSAJE_PLAN_CON_HISTORIAL`)
- Test: `apps/api/tests/integracion/gestion/planes-eliminar.test.ts` (nuevo)

**Interfaces:**
- Produces (SQL): `eliminar_plan_sin_membresias(p_plan uuid) RETURNS text` → `'eliminado' | 'no_existe' | 'con_historial'`. Solo actúa sobre planes del gimnasio del contexto (`app_gimnasio_id()`); un plan de otro gimnasio es `'no_existe'`.
- Produces (TS): `export const MENSAJE_PLAN_CON_HISTORIAL: string` = `'Este plan ya tuvo socios, así que no se puede eliminar: su historial quedaría sin plan. Puedes desactivarlo.'`
- Produces (TS): `export async function eliminarPlan(tx: ClienteTx, p: { id: string; gimnasioId: string | null; usuarioId: string }): Promise<void>` — lanza `noEncontrado('No encontramos ese plan.')` si `no_existe`, `conflicto(MENSAJE_PLAN_CON_HISTORIAL)` si `con_historial`; si borra, registra auditoría `PLAN_ELIMINAR` (entidad `'plan'`, `entidadId` el id borrado, `datos: { nombre, precio }`).

- [ ] **Step 1: Crear la rama.** `git switch -c eliminar-planes origin/main` (primero `git fetch`). Verificar con `git status` que el archivo de diseño y este plan siguen sin versionar y llevarlos a la rama.

- [ ] **Step 2: Write the failing tests** en `planes-eliminar.test.ts`, con el estilo de `planes-servicio.test.ts` (conexiones `conectarComoApp`/`conectarComoMigrador`, `crearGimnasioCompleto`, `enContexto`, `contextoDe`). Casos y aserciones:
  - `'borra un plan sin membresías y deja plan.eliminar con nombre y precio'`: tras `eliminarPlan`, `migrador.prisma.plan.count({ where: { id } })` es 0 y existe una fila de auditoría `PLAN_ELIMINAR` con `datos.nombre` igual al del plan.
  - `'con una membresía vigente responde conflicto MENSAJE_PLAN_CON_HISTORIAL y no borra'`.
  - `'con solo una membresía terminada también responde conflicto'` (crear con `crearMembresia` y poner `estado: 'terminada'` vía migrador).
  - `'un plan de otro gimnasio es no encontrado y sigue existiendo'` (contexto del gimnasio A, id de un plan del gimnasio B).
  - `'un plan inexistente es no encontrado'` (uuid al azar).
  - `'la aplicación no puede borrar planes directamente'`: `app.prisma.$executeRaw\`DELETE FROM planes WHERE id = ${id}::uuid\`` dentro de `enContexto` rechaza con error de permiso.

- [ ] **Step 3: Run to verify they fail.** `pnpm --filter @corexa/api vitest run tests/integracion/gestion/planes-eliminar.test.ts` (con el consentimiento de Prisma en el entorno). Esperado: FAIL, `eliminarPlan` no existe.

- [ ] **Step 4: Escribir la migración** copiando la forma de `20261208000000_eliminar_usuario_sin_actividad/migration.sql`: `LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public`; leer el plan con `SELECT ... FROM public.planes WHERE id = p_plan AND gimnasio_id = public.app_gimnasio_id() FOR UPDATE` (si no está: `RETURN 'no_existe'`); `DELETE FROM public.planes WHERE id = p_plan` dentro de un bloque `BEGIN ... EXCEPTION WHEN restrict_violation OR foreign_key_violation THEN RETURN 'con_historial'; END`; `RETURN 'eliminado'`. Cerrar con `REVOKE ALL ... FROM PUBLIC` y `GRANT EXECUTE ... TO corexa_aplicacion`. Comentario de cabecera: pedido del 2026-12-09, por qué la base decide el "uso".

- [ ] **Step 5: Implementar `eliminarPlan`** en `servicio.ts`: leer nombre y precio con `tx.plan.findUnique` (para la auditoría y para tener el dato antes de borrar), llamar `tx.$queryRaw<{ resultado: string }[]>\`SELECT eliminar_plan_sin_membresias(${id}::uuid) AS resultado\``, traducir el resultado como en la interfaz y auditar solo si fue `'eliminado'`. Agregar la constante en `auditoria.ts`.

- [ ] **Step 6: Aplicar la migración a la base de pruebas y correr los tests.** Mismo comando del paso 3; el script de tests ya migra `corexa_test`. Esperado: PASS (6 tests). Revisar también `pnpm --filter @corexa/api vitest run tests/integracion/seguridad` por si hay un inventario de funciones o permisos que deba incluir la nueva.

- [ ] **Step 7: Commit** (esperar OK del usuario): `feat: eliminar planes que nunca tuvieron membresías (función SQL y servicio)`.

---

### Task 2: Ruta `DELETE /v1/planes/:id`

**Files:**
- Modify: `apps/api/src/modules/planes/rutas.ts` (ruta nueva; actualizar el comentario "Un plan nunca se borra: se desactiva")
- Test: `apps/api/tests/integracion/gestion/planes-eliminar-ruta.test.ts` (nuevo)

**Interfaces:**
- Consumes: `eliminarPlan` y `MENSAJE_PLAN_CON_HISTORIAL` (Task 1); `requierePermiso('planes.gestionar')`, `esquemaParamId`, `enContexto`, `contextoDe`, `identidadDe` (ya importados en `rutas.ts`).
- Produces: `DELETE /v1/planes/:id` → `204` sin cuerpo; `404 'No encontramos ese plan.'`; `409 MENSAJE_PLAN_CON_HISTORIAL`; `403` para quien no tiene `planes.gestionar`.

- [ ] **Step 1: Write the failing tests** con `crearAppDePrueba`, `login`, `conToken` (como `eliminar-usuario.test.ts`), iniciando sesión como admin, staff y entrenador de un `crearGimnasioCompleto`:
  - `'el admin elimina un plan sin membresías: 204 y desaparece de GET /v1/planes'`.
  - `'el staff también puede: 204'`.
  - `'el entrenador recibe 403 y el plan sigue'`.
  - `'con una membresía responde 409 con MENSAJE_PLAN_CON_HISTORIAL'`.
  - `'eliminar dos veces: la segunda da 404'`.
  - `'una solicitud pendiente editar_plan sobre el plan eliminado se cierra como no_aplicable al aprobarla'`: reutilizar el armado de `solicitudes-planes-resolver.test.ts` (entrenador pide `editar_plan`, admin elimina el plan, admin aprueba la solicitud → la solicitud queda `no_aplicable` y la respuesta no es 500).

- [ ] **Step 2: Run to verify they fail** (`vitest run tests/integracion/gestion/planes-eliminar-ruta.test.ts`). Esperado: 404 de ruta inexistente en los primeros casos.

- [ ] **Step 3: Implementar la ruta** `app.delete('/:id', { preHandler: requierePermiso('planes.gestionar'), schema: { params: esquemaParamId } }, ...)` que corre `eliminarPlan` dentro de `enContexto(prisma, contextoDe(identidad), ...)` y responde `reply.status(204).send()` (mismo estilo que el borrado de usuarios en `gimnasios/rutas.ts`).

- [ ] **Step 4: Run tests.** Esperado: PASS (6). Después `pnpm --filter @corexa/api vitest run tests/integracion/gestion` completo y `pnpm -r typecheck` / `pnpm -r lint` (nombres de scripts en el `package.json` raíz).

- [ ] **Step 5: Commit** (esperar OK): `feat: DELETE /v1/planes/:id`.

---

### Task 3: Panel — botón, confirmación y sección "Desactivados"

**Files:**
- Create: `apps/admin/src/components/planes/dialogo-eliminar-plan.tsx`
- Modify: `apps/admin/src/app/(panel)/planes/page.tsx`
- Test: `apps/admin/e2e/planes-eliminar.spec.ts` (nuevo); revisar `planes-por-mes.spec.ts`, `solicitudes-planes.spec.ts`, `flujo-principal.spec.ts` y `cambiar-plan.spec.ts` por si dependen del orden o de ver planes inactivos en la lista principal.

**Interfaces:**
- Consumes: `DELETE /v1/planes/:id` (Task 2); `pedir(ruta, { metodo: 'DELETE' })`, `erroresDeApi`, `Dialogo`, `Boton variante="peligro"`, `AlertaFormulario`, `useAvisos` (como en `components/gimnasios/usuarios-gimnasio.tsx`).
- Produces: `export function DialogoEliminarPlan(props: Readonly<{ plan: Plan | null; alCerrar: () => void; alEliminar: () => void }>)`. Abierto cuando `plan !== null`.

- [ ] **Step 1: Write the failing E2E** `planes-eliminar.spec.ts` (estilo de `planes-por-mes.spec.ts`, `entrarComoAdmin`, `irAlMenu`, sufijo único por corrida):
  - `'elimina un plan sin socios tras confirmar'`: crear plan, abrir "Editar", botón "Eliminar plan", el diálogo dice "No se puede deshacer", confirmar; la tarjeta desaparece y aparece el aviso "Plan eliminado."
  - `'un plan con socios no se elimina y el mensaje sugiere desactivarlo'`: crear plan, inscribir un socio con él (flujo de `planes-por-mes.spec.ts`), intentar eliminar → el diálogo muestra el texto de `MENSAJE_PLAN_CON_HISTORIAL` y la tarjeta sigue.
  - `'los planes desactivados van en la sección plegable "Desactivados"'`: desactivar un plan creado; no está entre las tarjetas visibles; al abrir el `<details>` "Desactivados (1)" sí aparece.

- [ ] **Step 2: Run to verify it fails.** `pnpm --filter @corexa/admin e2e -- planes-eliminar.spec.ts` (confirmar el nombre del script en `apps/admin/package.json`; el E2E levanta API y panel contra `corexa_test`).

- [ ] **Step 3: Implementar `DialogoEliminarPlan`**: confirmación sin campo de texto, con el nombre del plan en negrita, "No se puede deshacer", botones "Cancelar" (secundario) y "Eliminar plan" (`peligro`, con `cargando`); al éxito avisa `'Plan eliminado.'` y llama `alEliminar`; ante error muestra `erroresDeApi(error_).general` en `AlertaFormulario` sin cerrar.

- [ ] **Step 4: Cambiar `page.tsx`.** (a) En `FormularioPlan`, solo con `modo === 'guardar'` y `plan !== null`, agregar un botón `variante="peligro"` "Eliminar plan" a la izquierda del pie, que cierra el formulario y abre el diálogo (estado nuevo `eliminando: Plan | null` en `PaginaPlanes`; `FormularioPlan` recibe `alEliminar: () => void`). (b) Separar `datos.planes` en activos y desactivados; los activos se dibujan como hoy; los desactivados van debajo en `<details>` con `<summary>` "Desactivados (n)", cerrado por defecto y solo si n > 0, con la misma tarjeta (extraerla a un componente local `TarjetaPlan` para no duplicarla). (c) Mantener `Plan activo` como está.

- [ ] **Step 5: Run E2E del archivo nuevo y de los 4 existentes listados arriba.** Esperado: PASS; si alguno buscaba un plan inactivo en la lista principal, ajustarlo para abrir "Desactivados" primero.

- [ ] **Step 6: Commit** (esperar OK): `feat: eliminar planes y sección de desactivados en el panel`.

---

### Task 4: Documentación y cierre

**Files:**
- Modify: `README.md` (sección de planes / auditoría: regla de eliminación, `plan.eliminar`), `CLAUDE.md` si menciona "un plan nunca se borra" (buscar con Grep), `docs/superpowers/specs/2026-12-09-eliminar-planes-design.md` (marcar "Implementado").

- [ ] **Step 1: Buscar y corregir** toda frase que diga que los planes no se borran (`Grep "nunca se borra|solo se desactiva"` en README, CLAUDE.md y `apps/`), y documentar la regla nueva y cómo vaciar un plan en uso (mover socios con "Cambiar plan").
- [ ] **Step 2: Verificación final.** `pnpm -r typecheck`, `pnpm -r lint`, suites de integración y E2E de planes en verde; `git status` limpio salvo lo esperado.
- [ ] **Step 3: Con el OK del usuario:** commit, push de `eliminar-planes`, abrir PR, esperar CI y SonarCloud en verde (leer avisos si falla; el usuario los pega), fusionar con su aprobación. Al fusionar, la migración se aplica con el deploy: lanzar `trigger_deploy` de la API primero y del panel después si Render no despliega solo, y comprobar en logs que `20261217000000` quedó aplicada.
