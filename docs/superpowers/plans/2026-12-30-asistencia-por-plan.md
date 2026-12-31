# Asistencia por plan: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que el dueño vea, plan por plan, cuántos ingresos hubo, cuántas personas vinieron y cuánto viene cada una, sin que un cambio de plan altere los meses ya pasados.

**Architecture:** cada ingreso guarda el plan que el socio tenía al entrar. Un solo cálculo en `reporteDeAsistencia` alimenta la pantalla de Asistencia, el Excel del mes y el tablero de Reportes.

**Tech Stack:** el del repositorio. Sin dependencias ni variables nuevas.

**Spec:** `docs/superpowers/specs/2026-12-30-asistencia-por-plan-design.md` (aprobada el 2026-12-30).

**Rama:** `asistencia-por-plan`, desde `main` después de fusionar "Crear socio desde el QR".

**Cuándo:** se publica **antes** de ordenar los planes de Cosmos. Los ingresos ya guardados toman el plan que cada socio tiene el día de la publicación.

## Precisiones respecto del diseño

1. **"No vinieron"** cuenta a los socios activos, no eliminados, que hoy tienen ese plan (también si está congelado, igual que "Dejaron de venir") y que no tienen ningún ingreso válido en las fechas, con ningún plan. Quien cambió de plan y vino con el anterior no cuenta como ausente.
2. **La tabla parte con las filas de los planes con ingresos y suma los planes sin ingresos que alguien tiene hoy.** "Sin plan" aparece solo si hubo ingresos así, siempre al final.
3. **En el tablero de Reportes** el gráfico muestra solo ingresos por plan. Las otras tres cifras quedan en Asistencia y en el Excel.

## Global Constraints

- `asistencias.plan_id` es opcional. En toda consulta el plan de un ingreso es `coalesce(a.plan_id, m.plan_id)`, con `m` la membresía del ingreso (`LEFT JOIN`): cubre lo que registre la versión anterior mientras se publica.
- Los ingresos anulados no cuentan.
- La suma de `ingresos` de todas las filas es igual al total de ingresos del rango.
- Orden: por ingresos de mayor a menor, después por nombre; "Sin plan" al final.
- `visitasPorPersona`: ingresos dividido por personas, con un decimal; 0 si no hubo personas.
- Permiso `reportes.ver`, sin permisos nuevos. El entrenador recibe 403, como hoy.
- El nombre que se muestra es el que el plan tiene hoy.
- Los esquemas nuevos llevan `.default([])`: un panel nuevo frente a una API anterior no se rompe.
- El Excel de asistencia suma "Plan" como **última** columna. Las demás no se mueven.
- Repositorio público: solo datos ficticios. Las pruebas no dependen de la hora real.

**Textos exactos**

| Dónde | Texto |
| --- | --- |
| Título de la tabla (pantalla y Excel) | Asistencia por plan |
| Columnas | Plan · Ingresos · Personas · Visitas por persona · No vinieron |
| Bajo la tabla | "No vinieron" son los socios activos que hoy tienen ese plan y no entraron en estas fechas. |
| Fila sin membresía | Sin plan (en "No vinieron", un guion) |
| Tablero de Reportes | Ingresos por plan |
| Sin datos | Sin ingresos en estas fechas. |

## Review Focus

1. **Un socio cambió de plan a mitad de mes:** sus ingresos se reparten y cuenta como persona en los dos planes, pero el total de ingresos no se duplica (Task 1).
2. **Alguien consulta un mes pasado después de ordenar los planes:** el resultado es el mismo que antes de ordenarlos (Task 1).
3. **Un plan que se paga y nadie usa:** aparece con 0 ingresos y todos sus socios en "No vinieron" (Task 1).
4. **Un gimnasio con 15 planes de nombre largo en un celular de 360 px:** no hay desborde (Task 3).
5. **Un gimnasio que aún no registra ingresos:** ni la pantalla ni el Excel fallan (Tasks 2 y 3).

---

### Task 1: Guardar el plan y calcular el reporte

**Files:** Create `apps/api/prisma/migrations/20270105000000_asistencia_por_plan/migration.sql`, `apps/api/tests/integracion/gestion/asistencia-por-plan.test.ts`. Modify `apps/api/prisma/schema.prisma`, `apps/api/src/modules/asistencia/servicio.ts`, `apps/api/src/modules/asistencia/reportes.ts`, `packages/shared/src/esquemas/asistencia.ts`, `apps/api/tests/integracion/seguridad/asistencia-aislamiento.test.ts`.

**Produces:**
- Columna `asistencias.plan_id UUID NULL`, llave `(gimnasio_id, plan_id)` a `planes (gimnasio_id, id)` con `ON DELETE RESTRICT ON UPDATE RESTRICT`, y relleno único: `UPDATE asistencias SET plan_id = m.plan_id FROM membresias m WHERE m.id = asistencias.membresia_id`. Sin permisos nuevos: la aplicación puede insertar la columna y no actualizarla.
- `registrarIngreso` lee `plan_id` de `v_estado_socios` en la consulta que ya hace y lo guarda. Sigue siendo el único lugar que crea ingresos.
- En `esquemaReporteAsistencia`:

```ts
porPlan: z
  .array(
    z.object({
      planId: z.string().nullable(), // null: sin plan
      plan: z.string(),
      ingresos: z.number(),
      personas: z.number(),
      visitasPorPersona: z.number(),
      noVinieron: z.number().nullable(), // null en "Sin plan"
    }),
  )
  .default([]),
```

- `porPlan(tx: ClienteTx, rango: Rango): Promise<ReporteAsistencia['porPlan']>` en `reportes.ts`, usado por `reporteDeAsistencia`.
- `excedieron` usa el plan del momento (`coalesce`) para el máximo de visitas.

- [ ] **Step 1: pruebas que fallan.** Un ingreso por recepción, por tablet y por cartel guardan el plan vigente; sin membresía queda nulo. Dos ingresos con un cambio de plan entre medio (`PUT /v1/socios/:id/membresia`): uno en cada plan, la persona cuenta en ambos, `ingresos` suma 2. Con `porPlan` guardado antes, cambiar de plan a todos no cambia los ingresos ni las personas del mes anterior. Anulados fuera. Plan con 2 socios activos, 1 inactivo y sin ingresos: `{ ingresos: 0, personas: 0, visitasPorPersona: 0, noVinieron: 2 }`. "Sin plan" al final y con `noVinieron: null`. Un ingreso con `plan_id` nulo y membresía cuenta en el plan de su membresía. La suma de `ingresos` es igual a la de `porDia`. `excedieron` con un plan de 3 visitas cambiado después a uno sin límite: la semana antigua sigue apareciendo. Aislamiento: no se puede guardar un plan de otro gimnasio, y el reporte de A no cuenta ingresos de B. Un plan con ingresos no se elimina (409, como hoy).
- [ ] **Step 2: prueba de la migración.** Sobre una base con ingresos con y sin membresía creados antes de esta migración, el relleno pone el plan de la membresía y deja nulo el resto.
- [ ] **Step 3:** FAIL. **Step 4:** migración y código. **Step 5:** esas pruebas, `asistencia*`, `planes-eliminar*`, `socios-eliminar-datos*`, `seed` y `db:drift` → PASS.
- [ ] **Step 6:** commit `feat(asistencia): guardar el plan de cada ingreso y sumar por plan`.

### Task 2: Excel y totales del mes

**Files:** Modify `apps/api/src/modules/exportaciones/libro.ts`, `informe-datos.ts`, `informe.ts`, `apps/api/src/modules/reportes/totales.ts`, `packages/shared/src/esquemas/reportes.ts`, `apps/api/tests/integracion/gestion/exportaciones.test.ts`, `informe-datos.test.ts`, `informe-del-mes.test.ts`, `reportes-mes.test.ts`, `apps/api/tests/unit/exportaciones-informe.test.ts`, `reportes-totales.test.ts`.

**Consumes:** `ReporteAsistencia['porPlan']` de Task 1.

**Produces:**
- `COLUMNAS_ASISTENCIA` termina en `{ titulo: 'Plan' }` y `filasDeAsistencia` agrega el nombre del plan del momento (`null` si no tenía).
- `DatosInforme['asistencia']` suma `porPlan`, tomado de `reporteDeAsistencia`.
- `tablasDeAsistencia` agrega como segunda tabla "Asistencia por plan": Plan (22), Ingresos (12, número), Personas (12, número), Visitas por persona (20, número, formato `0.0`) y No vinieron (14, número; celda vacía si es `null`).
- `esquemaReporteMes.asistencia` suma `porPlan: z.array(z.object({ plan: z.string(), ingresos: z.number() })).default([])`; `totalesDelMes` lo llena con los planes que tienen ingresos.

- [ ] **Step 1: pruebas que fallan.** El Excel de asistencia conserva sus 8 columnas en orden y suma "Plan" en la novena. La hoja Asistencia del informe trae la tabla con los mismos números que `GET /v1/asistencia/reportes` para ese mes. `GET /v1/reportes/mes` trae `porPlan` y su suma es `asistencia.ingresos`. Un gimnasio sin ingresos: `asistencia: null` y el libro sin esa hoja, como hoy. Entrenador: 403 en los tres.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** esas pruebas → PASS.
- [ ] **Step 5:** commit `feat(reportes): asistencia por plan en los Excel y los totales del mes`.

### Task 3: Pantallas

**Files:** Create `apps/admin/src/components/asistencia/por-plan.tsx`. Modify `components/asistencia/reportes.tsx`, `components/reportes/barras.tsx`, `components/reportes/tablero.tsx`, `apps/admin/e2e/asistencia.spec.ts`, `apps/admin/e2e/reportes.spec.ts`.

**Consumes:** `porPlan` de Tasks 1 y 2.

**Produces:**
- `<AsistenciaPorPlan filas={r.porPlan} />`, a todo el ancho, primera en Asistencia → Reportes después de los dos gráficos: tabla con encabezados de columna desde 640 px y, en el celular, una tarjeta por plan con las cuatro cifras y su nombre. Decimales con coma.
- `BarrasHorizontales` acepta `formato?: (valor: number) => string` (por defecto `formatearPesos`), para mostrar cantidades.
- "Ingresos por plan" en el tablero, en la sección de asistencia, con el mismo límite y "Ver todos" que "Cobrado por plan".

- [ ] **Step 1: E2E que fallan** (escritorio y celular): dos planes con ingresos, uno sin ingresos y un ingreso sin plan; las cifras de la tabla, el orden, el guion y la nota; cambiar las fechas a un rango vacío muestra "Sin ingresos en estas fechas." y los socios que no vinieron; el tablero muestra "Ingresos por plan". Capturas a 1280, 390 y 360 px con nombres de plan de 40 caracteres, sin desborde.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** esos dos archivos en los dos proyectos → PASS.
- [ ] **Step 5:** commit `feat(panel): asistencia por plan en Asistencia y Reportes`.

### Task 4: Documentación y cierre (sesión principal)

**Files:** Modify `README.md` (_Control de asistencia_ y _Reportes_), `CLAUDE.md` (_Estado del proyecto_), el diseño (precisiones de lo construido).

- [ ] **Step 1:** README: qué cuenta cada cifra, que el plan es el del momento del ingreso y desde cuándo vale (los anteriores a la publicación tienen el plan de ese día).
- [ ] **Step 2:** abrir los dos Excel en Excel 16 y comprobar que no pide reparar.
- [ ] **Step 3:** revisión independiente de toda la rama, con las capturas.
- [ ] **Step 4:** formato, lint, tipos, unitarias, integración completa con base nueva, E2E, `db:drift` y build → PASS.
- [ ] **Step 5:** commit, push y PR; CI y SonarCloud en verde. Publicar con el OK del usuario, API antes que el panel. Avisarle que ya puede ordenar los planes de Cosmos.
