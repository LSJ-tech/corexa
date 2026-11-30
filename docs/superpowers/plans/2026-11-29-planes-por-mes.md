# Planes por mes y visitas por semana — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Planes con duración en meses que respetan el día de pago del socio, y un reporte de visitas semanales por sobre el plan.

**Architecture:** El cálculo vive en `packages/shared` (puro y probado). La base agrega `planes.duracion_meses`, `planes.visitas_semana` y `membresias.dia_pago`. Cada lugar que hoy suma `duracionDias` pasa por una sola función.

**Tech Stack:** TypeScript, Zod 4, Prisma 7, PostgreSQL 18, Fastify 5, Next 16, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-29-planes-por-mes-design.md`

## Global Constraints

- La API sigue enviando `duracionDias` (paneles antiguos); los campos nuevos son opcionales al leer.
- Planes por días: comportamiento idéntico al actual.
- Sin deuda acumulada; sin avisos ni bloqueos por visitas de más.
- SonarCloud 0 avisos y 0 % duplicación; rama `planes-por-mes`, publicar con OK del usuario.

## Review Focus

1. Socio con plan **cambiado de días a meses**: su próxima renovación usa `dia_pago` (el día de su vencimiento actual). → Test en Task 3.
2. **29 de febrero** como día de inicio y años no bisiestos. → Test en Task 1.
3. Pago registrado con **fecha retroactiva** (hasta 7 días) en un plan por meses. → Test en Task 1.
4. **Vista previa del pago** en el panel igual al resultado del servidor. → Test E2E en Task 5.
5. Visita **anulada** no cuenta para "Excedieron su plan". → Test en Task 4.

---

### Task 1: Cálculo compartido

**Files:** Modify `packages/shared/src/pagos.ts`, `packages/shared/src/periodos.ts`; Test `packages/shared/src/pagos.test.ts`, `periodos.test.ts`.

**Interfaces — Produces:**
- `fechaConDia(anio: number, mes: number, dia: number): FechaISO` (mes 1–12; día recortado al último del mes).
- `sumarMesesConDia(fecha: FechaISO, meses: number, dia: number): FechaISO` (meses puede ser negativo).
- `interface DuracionPlan { duracionDias: number; duracionMeses: number | null }`.
- `vencimientoInicial(inicio: FechaISO, plan: DuracionPlan): FechaISO`.
- `calcularNuevoVencimiento(p: { vencimiento; fechaPago; plan: DuracionPlan; diaPago: number }): FechaISO` (reemplaza la firma con `duracionDias`; los llamados existentes se actualizan en las tareas 3 y 5).
- `textoDuracion(plan: DuracionPlan): string` → "1 día", "30 días", "1 mes", "3 meses".

- [ ] Step 1: tests con todos los ejemplos de spec §4, más: inicio 29-02-2028 mensual → 29-03-2028 y 28-02-2029 en anual; 31-12 + 1 mes → 31-01 del año siguiente; pago retroactivo (fecha de pago < hoy) con plan vigente; plan por días con los casos actuales sin cambio.
- [ ] Step 2: `pnpm --filter @corexa/shared test` → FAIL.
- [ ] Step 3: implementar.
- [ ] Step 4: → PASS. Commit `feat(planes): cálculo de vencimientos por mes`.

### Task 2: Base de datos y esquemas

**Files:** Create `apps/api/prisma/migrations/20261203000000_planes_por_mes/migration.sql`; Modify `schema.prisma`, `packages/shared/src/esquemas/gestion.ts`; Test `apps/api/tests/integracion/seguridad/invariantes.test.ts` (sin cambio de conteo) y uno nuevo de constraints.

**Interfaces — Produces:** columnas de spec §5 con CHECK (`duracion_meses BETWEEN 1 AND 120`, `visitas_semana BETWEEN 1 AND 7`, `dia_pago BETWEEN 1 AND 31`, `duracion_meses IS NULL OR duracion_dias = duracion_meses * 30`); backfill `dia_pago = extract(day from vencimiento)`; `GRANT UPDATE (duracion_meses, visitas_semana) ON planes` y `(dia_pago) ON membresias`. Esquemas: `esquemaCrearPlan` gana `duracionMeses?: number | null` y `visitasSemana?: number | null` (si llega `duracionMeses`, el servidor fija `duracionDias = 30 × meses`); `esquemaPlan` gana ambos como `nullable().optional()`; la membresía del detalle del socio gana `diaPago` opcional.

- [ ] Step 1: test de constraints (rechaza `dia_pago` 0 y 32, `visitas_semana` 8, plan mensual con `duracion_dias` ≠ 30×meses).
- [ ] Step 2: FAIL. Step 3: migración y esquemas. Step 4: PASS y `pnpm db:drift` sin diferencias. Commit.

### Task 3: API — todo vencimiento pasa por el cálculo nuevo

**Files:** Modify `modules/planes/rutas.ts`, `modules/socios/rutas.ts` (alta), `modules/socios/asignar-plan.ts`, `modules/pagos/servicio.ts`, `modules/importaciones/rutas.ts`, `modules/socios/congelar.ts`, `modules/socios/detalle.ts`; Test `tests/integracion/gestion/planes-por-mes.test.ts`.

**Interfaces — Consumes:** Task 1 y 2. Alta y asignar plan: `vencimientoInicial`, `diaPago = día(inicio)`. Pago: `calcularNuevoVencimiento` con `membresia.diaPago`. Importación: `diaPago = día(vencimiento)`, `inicio = sumarMesesConDia(vencimiento, -N, día)` en planes por meses. Reactivar: `diaPago = día(nuevo vencimiento)`.

- [ ] Step 1: tests: crear plan mensual (API devuelve `duracionMeses: 1`, `duracionDias: 30`); alta el 31 → vence fin del mes siguiente; tres pagos seguidos recorren 28-02 → 31-03 → 30-04; pago atrasado conserva el día; anulación devuelve el vencimiento y no toca `diaPago`; importación; reactivación; plan editado de días a meses (Review Focus 1); staff no edita planes.
- [ ] Step 2: FAIL. Step 3: implementar. Step 4: `pnpm --filter @corexa/api test:integracion` completo → PASS. Commit.

### Task 4: Reporte "Excedieron su plan"

**Files:** Modify `modules/asistencia/reportes.ts`, `packages/shared/src/esquemas/asistencia.ts`, `apps/admin/src/components/asistencia/reportes.tsx`; Test `tests/integracion/gestion/asistencia-reportes.test.ts`.

**Interfaces — Produces:** `esquemaReporteAsistencia.excedieron: { socioId, nombre, apellido, semana: string /* lunes AAAA-MM-DD */, dias: number, maximo: number }[]`, ordenado por semana descendente y apellido. SQL: asistencias no anuladas del rango → membresía → plan con `visitas_semana` no nulo; `date_trunc('week', fecha)`; `count(DISTINCT fecha) > visitas_semana`.

- [ ] Step 1: tests: 3 días en una semana con plan 2x aparece; 2 días no; dos ingresos el mismo día cuentan uno; ingreso anulado no cuenta; plan sin límite nunca aparece; aislamiento entre gimnasios.
- [ ] Step 2: FAIL. Step 3: implementar, y en el panel una tarjeta "Excedieron su plan (N)" con el mismo estilo de "Dejaron de venir". Step 4: PASS. Commit.

### Task 5: Panel

**Files:** Modify `app/(panel)/planes/page.tsx` (selector Días/Meses y "Máximo de visitas por semana (opcional)"), `components/formulario-socio.tsx` y `components/socios/asignar-plan.tsx` (etiqueta con `textoDuracion`), `components/pagos/dialogo-registrar-pago.tsx` (vista previa con el cálculo nuevo y `diaPago`); Test `apps/admin/e2e/planes-por-mes.spec.ts`.

- [ ] Step 1: E2E: crear "Mensual de prueba" en meses con máximo 2; inscribir un socio; registrar un pago y ver que la vista previa del vencimiento es igual al vencimiento guardado (Review Focus 4).
- [ ] Step 2: FAIL. Step 3: implementar. Step 4: `pnpm lint && pnpm typecheck && playwright test` → PASS. Commit.

### Task 6: Cierre

- [ ] README (planes y reporte), `CLAUDE.md` Estado (cambio aprobado a §9 para planes por meses), suite completa, CI verde, revisión independiente, y pedir OK para publicar con ejemplos reales de vencimientos.
