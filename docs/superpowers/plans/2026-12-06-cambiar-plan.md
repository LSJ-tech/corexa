# Cambiar plan desde la ficha (Entrega 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que administrador y staff puedan cambiar el plan de un socio y corregir su fecha de inicio sin perdonar ni inflar deuda.

**Architecture:** La regla vive en una función pura de `@corexa/shared` que usan la API (para decidir) y el panel (para mostrar el resultado antes de guardar). La API edita la membresía vigente con ella bloqueada; los pagos no se tocan.

**Tech Stack:** pnpm + Turborepo, Fastify + Zod + Prisma 7 + PostgreSQL (RLS), Next.js, Vitest, Playwright. Sin migración.

**Spec:** `docs/superpowers/specs/2026-12-06-importacion-flexible-y-cambio-de-plan-design.md` ("Entrega 2")

## Global Constraints

- Rama nueva `cambiar-plan` desde `main` **después** de fusionar la Entrega 1. Publicar necesita OK explícito del dueño.
- "Pagado" = la membresía vigente tiene al menos un pago sin anular.
- Sin pagos: plan e inicio libres; el vencimiento es inicio + un periodo y se mueve solo si cambia el inicio o la duración.
- Con pagos y al día: el plan rige desde el próximo pago; el vencimiento no se mueve; el inicio es informativo.
- Con pagos y vencida (vencimiento anterior a hoy): el plan no se cambia hasta pagar lo atrasado; el inicio sí se corrige.
- Congelada: no se cambia nada.
- La fecha de inicio nunca queda después del vencimiento. Cambiar de plan quita el precio especial.
- Permiso `membresias.cambiar`: admin y staff. El entrenador sigue asignando el primer plan (`membresias.gestionar`).
- Pruebas de integración y E2E reinician `corexa_test` (consentimiento del dueño en la sesión); nunca dos a la vez.
- Antes de cada commit, sin secretos ni datos personales. En `CLAUDE.md` solo "Estado del proyecto".

## Review Focus

1. Otra pantalla abierta con el plan anterior registra un pago: recibe 409 y pide recargar, no suma la duración nueva en silencio (Task 2).
2. Anular el último pago después de cambiar de plan: se puede y devuelve el vencimiento anterior (Task 2).
3. Una solicitud de precio especial pedida para el plan anterior: al aprobarla queda "no aplicable", no se aplica al plan nuevo (Task 2).
4. Plan vigente ya desactivado: se puede corregir el inicio sin elegir otro (Task 2).
5. Inicio 31 de enero en un plan mensual: vence el último día de febrero y el día de pago sigue siendo 31 (Task 1).

---

### Task 1: La regla del cambio

**Files:**
- Modify: `packages/shared/src/pagos.ts`, `pagos.test.ts`
- Modify: `packages/shared/src/permisos.ts`, `permisos.test.ts`, `auditoria.ts`, `esquemas/gestion.ts`

**Interfaces:**
- Produces:

```ts
export interface CambioDePlan {
  hoy: FechaISO;
  congelada: boolean;
  tienePagos: boolean;
  actual: { planId: string; plan: DuracionPlan; inicio: FechaISO; vencimiento: FechaISO; diaPago: number | null };
  nuevo: { planId: string; plan: DuracionPlan; inicio: FechaISO };
}
export type PrevisionDeCambio =
  | { ok: true; vencimiento: FechaISO; diaPago: number; periodos: number }
  | { ok: false; campo: 'planId' | 'inicio'; mensaje: string };
export function previsionDeCambio(p: CambioDePlan): PrevisionDeCambio;
```

- Produces: `esquemaCambiarPlan = z.strictObject({ planId: id, inicio: esquemaFecha, vencimientoEsperado: esquemaFecha })` y su tipo `DatosCambiarPlan`; permiso `'membresias.cambiar': ['admin', 'staff']`; `ACCIONES_AUDITORIA.MEMBRESIA_EDITAR = 'membresia.editar'`; en `esquemaSocioDetalle.membresia`, `tienePagos: z.boolean().default(true)`.

- [ ] **Step 1: Pruebas que fallan.** Con `hoy = 2026-12-06`, plan `mensual` (`duracionMeses: 1`), `trimestral` (3) y membresía base `inicio 2026-11-10`, `vencimiento 2026-12-10`, `diaPago 10`:

| Caso | Entrada | Esperado |
|---|---|---|
| sin pagos, cambia inicio | inicio 2026-12-01 | vence 2027-01-01, diaPago 1, periodos 0 |
| sin pagos, cambia a trimestral | mismo inicio | vence 2027-02-10, diaPago 10 |
| sin pagos, otro mensual | mismo inicio | vence 2026-12-10 (no se mueve) |
| sin pagos, inicio 2026-01-31 | | vence 2026-02-28, diaPago 31, periodos > 0 |
| con pagos al día, a trimestral | | vence 2026-12-10, diaPago 10, periodos 0 |
| con pagos al día, vence hoy | vencimiento = hoy | `ok: true` |
| con pagos, vencida, cambia plan | vencimiento 2026-12-05 | `campo: 'planId'`, `Primero registra el pago de lo atrasado; después se puede cambiar el plan.` |
| con pagos, vencida, solo inicio | inicio 2026-11-01 | `ok: true`, vencimiento igual |
| con pagos, inicio posterior al vencimiento | inicio 2026-12-11 | `campo: 'inicio'`, `La fecha de inicio no puede ser posterior al vencimiento.` |
| congelada | cualquier cambio | `campo: 'planId'`, `La membresía está congelada. Reactívala antes de continuar.` |
| nada cambia | | `campo: 'planId'`, `No hay cambios para guardar.` |

En `permisos.test.ts`: `'membresias.cambiar': { admin: true, staff: true, entrenador: false }`.

Run: `pnpm --filter @corexa/shared test` → FAIL.

- [ ] **Step 2: Implementar.** Orden de las comprobaciones: congelada, sin cambios, vencida con pagos, inicio contra vencimiento. "Cambia la duración" compara `duracionMeses ?? null` y, si es nulo, `duracionDias`. Si el vencimiento se recalcula, `diaPagoPara(nuevo.plan, diaDe(nuevo.inicio), vencimiento)`; si no, `diaPagoPara(nuevo.plan, actual.diaPago ?? diaDe(vencimiento), vencimiento)`.

- [ ] **Step 3: Verificar** — `pnpm --filter @corexa/shared test && pnpm --filter @corexa/shared build && pnpm typecheck` → PASS.

- [ ] **Step 4: Commit** — `git commit -m "feat: regla para cambiar el plan de una membresía"` (con el plan).

---

### Task 2: API

**Files:**
- Create: `apps/api/src/modules/socios/cambiar-plan.ts`
- Create: `apps/api/tests/integracion/gestion/socios-cambiar-plan.test.ts`
- Modify: `apps/api/src/app.ts` (registrar con prefijo `/v1/socios`), `socios/detalle.ts` (`tienePagos`)
- Modify: `apps/api/src/modules/socios/acciones-membresia.ts`, `solicitudes/acciones.ts`, `solicitudes/detalle.ts`

**Interfaces:**
- Consumes: Task 1; `membresiaBloqueada(tx, socioId)`.
- Produces: `PUT /v1/socios/:id/membresia` (cuerpo `esquemaCambiarPlan`) → `{ socio: SocioDetalle }`; `rutasCambiarPlan(prisma)`.

- [ ] **Step 1: Pruebas de integración que fallan**

```ts
it('sin pagos: cambia plan e inicio y recalcula el vencimiento', ...)       // 200; fila y diaPago
it('con pagos al día: cambia el plan sin mover el vencimiento y quita el precio especial', ...)
it('con pagos y vencida: 409 con el mensaje, y nada cambia', ...)
it('congelada: 409', ...)
it('el entrenador recibe 403', ...)
it('otro gimnasio recibe 404', ...)
it('un plan inactivo o de otro gimnasio no se puede elegir', ...)           // mismo error que asignar-plan
it('con el plan vigente desactivado se puede corregir solo el inicio', ...)
it('si el vencimiento esperado no coincide: 409', ...)
  // 'El nuevo vencimiento no es el que muestra tu pantalla. Recarga la página y revisa antes de guardar.'
it('queda auditado con antes y después', ...)                               // membresia.editar
it('anular el último pago después del cambio devuelve el vencimiento anterior', ...)
it('un pago calculado con el plan anterior recibe 409', ...)                // vencimientoEsperado viejo
it('una solicitud de precio especial del plan anterior queda no aplicable', ...)
  // el entrenador pide, se cambia el plan, el admin aprueba → no aplicable, precioEspecial null
it('la ficha dice si la membresía tiene pagos', ...)                        // tienePagos false → true; anulado → false
```

Run: `pnpm --filter @corexa/api test:integracion socios-cambiar-plan` → FAIL (404 en la ruta).

- [ ] **Step 2: Ruta.** Permiso `membresias.cambiar`. En una transacción: `membresiaBloqueada`; el plan nuevo debe ser del gimnasio y, si es distinto del actual, estar activo; contar pagos no anulados; `previsionDeCambio`. Un `ok: false` por congelada o vencida responde 409; sin cambios o inicio inválido, error de validación en su `campo`. Si `vencimiento !== vencimientoEsperado`, 409. Actualiza `planId`, `inicio`, `vencimiento`, `diaPago` y, si cambió el plan, `precioEspecial` y `motivoPrecioEspecial` a `null`. Audita `{ socioId, antes, despues }` con esos campos.

- [ ] **Step 3: Solicitudes.** La huella de `precio_especial` guarda además `planId` (opcional al leer, por las pendientes anteriores); `cambiarPrecioEspecial` acepta `planEsperadoId` y responde `MENSAJE_MEMBRESIA_CAMBIO` si no coincide; el detalle de la solicitud no muestra plan ni precio actual en ese caso. Congelar y reactivar no cambian.

- [ ] **Step 4: Verificar** — `pnpm typecheck && pnpm lint && pnpm test && pnpm --filter @corexa/api test:integracion` → PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: la API permite cambiar el plan y la fecha de inicio"`

---

### Task 3: Botón "Cambiar plan" en la ficha

**Files:**
- Create: `apps/admin/src/components/socios/cambiar-plan.tsx`, `apps/admin/e2e/cambiar-plan.spec.ts`
- Modify: `apps/admin/src/components/socios/asignar-plan.tsx` (exportar `Prevision`, recibiendo `{ vencimiento, periodos, precio }`)
- Modify: `apps/admin/src/app/(panel)/socios/[id]/page.tsx` (`TarjetaMembresia`), `apps/admin/playwright.config.ts` (sumar `cambiar-plan` a `celular`)

**Interfaces:**
- Consumes: `previsionDeCambio`, `esquemaCambiarPlan`, `membresia.tienePagos`, `PUT /v1/socios/:id/membresia`.
- Produces: `CambiarPlan({ socioId, membresia, alCambiar })`.

- [ ] **Step 1: E2E que falla.** Crear un socio nuevo → "Cambiar plan" → mover el inicio 5 días atrás: se ve `Vence el …` → guardar y la ficha muestra ese vencimiento → registrar un pago → "Cambiar plan", elegir otro plan: se ve `El plan nuevo rige desde el próximo pago.` y el mismo vencimiento → guardar → la ficha muestra el plan nuevo.
Run: `pnpm test:e2e cambiar-plan` → FAIL (no existe el botón).

- [ ] **Step 2: Diálogo.** Título y botón `Cambiar plan`, solo con permiso `membresias.cambiar` y membresía vigente. Campos `Plan` (planes activos más el actual) e `Inicio del periodo pagado`, partiendo de los valores de hoy. Debajo, según `previsionDeCambio`: el mensaje de error con el botón de guardar deshabilitado, o la previsión (`Prevision`). Avisos: `El plan nuevo rige desde el próximo pago.` (con pagos y plan distinto) y `Se quitará el precio especial.` (plan distinto y precio especial). Al abrir sin cambios no se muestra error.

- [ ] **Step 3: Verificar** — `pnpm typecheck && pnpm lint && pnpm test:e2e cambiar-plan` → PASS en `escritorio` y `celular`.

- [ ] **Step 4: Commit** — `git commit -m "feat: botón Cambiar plan en la ficha del socio"`

---

### Task 4: Verificación completa y documentación

**Files:** `README.md` (roles y membresías), `CLAUDE.md` ("Estado del proyecto")

- [ ] **Step 1:** `pnpm format:check && pnpm typecheck && pnpm lint && pnpm test && pnpm build`, luego `pnpm test:integracion`, luego `pnpm test:e2e` → PASS.
- [ ] **Step 2:** Documentar la regla (la tabla de la spec) y el permiso nuevo; actualizar el estado. Commit `docs: estado tras Cambiar plan`.
- [ ] **Step 3:** Pedir OK para publicar. Al publicar, avisar que las pantallas abiertas deben recargarse.
