# Dashboard de Reportes: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que el administrador y el staff vean en la página Reportes cómo le fue al gimnasio en un mes, con los mismos números que el Excel.

**Architecture:** una función pura convierte `DatosInforme` (lo que ya usa el Excel) en totales sin personas; una ruta nueva los entrega; la página los dibuja con CSS y guarda el mes en la dirección.

**Tech Stack:** el del repositorio. Sin dependencias, migraciones ni variables nuevas.

**Spec:** `docs/superpowers/specs/2026-12-29-dashboard-reportes-design.md` (aprobada el 2026-12-29).

**Rama:** `reportes-dashboard`, sobre `informe-mes`.

## Global Constraints

- Permiso `reportes.ver`. Todo pasa por `enContexto` y RLS; sin gimnasio en la sesión, 403.
- La respuesta no lleva nombres de socios, teléfonos, referencias ni listas de personas. No se audita.
- Los números salen de `datosDelInforme`: no se escribe ninguna consulta nueva.
- Colores solo por tokens de `globals.css`. Barras de hasta 24 px de ancho en los gráficos claros, base recta y punta redondeada de 4 px. Un solo eje.
- Todo valor se puede leer sin pasar el mouse: a la vista o al tocar o enfocar la barra, y completo para lectores de pantalla.
- Controles de 44 px de alto como mínimo. Sin desborde a 360 px.
- Repositorio público: solo datos ficticios.

## Review Focus

1. **Gimnasio nuevo o mes sin pagos:** se dice con texto, sin gráficos vacíos ni "NaN%" o "Infinity" (Tasks 1 y 2).
2. **Una dirección con un mes inválido, futuro o muy antiguo:** muestra el mes en curso, no un error (Task 2).
3. **Cambiar rápido de mes:** nunca quedan a la vista los números de un mes con el título de otro (Task 2).
4. **Un nombre de plan muy largo o más de 8 planes:** no desborda a 360 px y "Ver todos" los muestra (Task 2).
5. **El mes más antiguo de la lista:** las barras de meses que la página no ofrece no son enlaces (Task 2).

---

### Task 1: Totales del mes en la API

**Files:** Modify `packages/shared/src/esquemas/reportes.ts` y su prueba. Create `apps/api/src/modules/reportes/totales.ts`, `apps/api/src/modules/reportes/rutas.ts`, `apps/api/tests/unit/reportes-totales.test.ts`, `apps/api/tests/integracion/gestion/reportes-mes.test.ts`. Modify `apps/api/src/app.ts`.

**Consumes:** `DatosInforme`, `datosDelInforme(tx, { gimnasioId, mes, ahora })` de `modules/exportaciones/informe-datos.ts`; `esquemaMesInforme`.

**Produces:**
- `esquemaReporteMes` y `type ReporteMes` en `@corexa/shared`:
  - `mes`, `desde`, `hasta`, `hoy`: fechas `AAAA-MM-DD` (`mes` es el primer día); `enCurso: boolean`
  - `cobrado: { monto, pagos, anulados, anterior: number; variacion: number | null }`
  - `porMes: { mes: string; monto: number }[]` (6, el último es el elegido)
  - `porMedio: { medio: string; monto: number }[]`; `porPlan: { plan: string; pagos: number; monto: number }[]` (todos, mayor a menor)
  - `socios: { activos, alDia, porVencer, vencidos, morosos, nuevos: number }`
  - `porCobrar: { socios: number; total: number }`
  - `asistencia: { ingresos: number; promedioPorDia: number; porHora: { hora: number; promedio: number }[]; porDiaSemana: { dia: number; promedio: number }[]; sinVenir: number } | null`
    - `promedioPorDia`: entero, entre los días con ingresos; 0 si no hubo.
    - `porHora`: de la primera a la última hora con ingresos; vacío si no hubo.
    - `porDiaSemana`: siempre 7, `dia` de 1 (lunes) a 7 (domingo); promedio con un decimal entre los días de esa semana que tuvieron ingresos, 0 si ninguno.
- `totalesDelMes(datos: DatosInforme): ReporteMes` (pura)
- `GET /v1/reportes/mes?mes=AAAA-MM`

- [ ] **Step 1: pruebas unitarias que fallan** con un `DatosInforme` a mano: cuatro lunes con 10, 20, 0 y 30 ingresos dan 20 el lunes; un domingo sin ingresos da 0; sin ingresos en el mes, `porHora` vacío y promedios en 0; `asistencia: null` sigue `null`; `porCobrar` suma y cuenta; el resultado serializado no contiene ningún nombre, apellido, teléfono ni referencia de los datos de entrada, y pasa `esquemaReporteMes.strict()`.
- [ ] **Step 2: implementar** esquema, función y verificar.
- [ ] **Step 3: pruebas de integración que fallan:** dos gimnasios (los totales son solo los propios); staff 200, entrenador 403, sin sesión 401; mes futuro, mal escrito o ausente 400; mismo monto que la tarjeta "Cobrado en el mes" del Excel y misma deuda que `renovacionesPendientes.monto` de `/v1/dashboard`; la respuesta no contiene el apellido del socio; no deja registro en `auditoria`.
- [ ] **Step 4: implementar la ruta y registrarla** con el prefijo `/v1/reportes`.
- [ ] **Step 5: verificar** unitarias, integración de `reportes-mes`, `informe` y `dashboard`, lint y tipos.

### Task 2: Página Reportes

**Files:** Modify `apps/admin/src/app/(panel)/reportes/page.tsx`, `apps/admin/e2e/reportes.spec.ts`. Create en `apps/admin/src/components/reportes/`: `mes.ts` (textos y direcciones del mes), `controles.tsx`, `cobrado.tsx`, `barras.tsx`, `hoy.tsx`, `tablero.tsx`. Delete `informe-del-mes.tsx`.

**Consumes:** `esquemaReporteMes`, `ReporteMes`, `mesesDeInforme`; `useConsulta`, `useHoy`, `descargar`, `guardarArchivo`; `formato.ts` del Dashboard.

**Produces:**
- `controles.tsx`: enlaces "Mes anterior" y "Mes siguiente" (sin enlace en los extremos), `Selector` "Mes" y botón "Descargar informe", en la línea del título.
- `cobrado.tsx`: bloque `bg-brand-intenso` con "Cobrado en diciembre", el monto, la comparación ("▲ 11,3% más que del 1 al 29 de noviembre"; mes cerrado: "que noviembre"; sin datos previos: "Sin cobros …"; igual: "Igual que …") y las seis barras. Cada barra de un mes ofrecido es un enlace con `aria-label` "noviembre: $4.010.000"; la elegida lleva `aria-current="true"` y color `solido-por-vencer`. A la vista, el monto corto del elegido y del mayor; los demás al pasar, tocar o enfocar.
- `barras.tsx`: `BarrasHorizontales` (nombre, detalle, barra y monto; con `limite` y "Ver todos") y `BarrasVerticales` (etiqueta a la vista en la mayor; las demás al tocar, pasar o enfocar).
- `hoy.tsx`: "Cómo está hoy" con "Al 29-12-2026. No cambia con el mes que elijas." y cuatro tarjetas: Por cobrar ("38 socios deben", "Ver a quién cobrar" → `/`), Socios activos ("162 al día y 14 por vencer", "Ver socios" → `/socios`), Socios morosos ("Además, 17 vencidos", "Ver morosos" → `/morosos`), Dejaron de venir ("15 días o más sin entrar", "Ver quiénes son" → `/asistencia?vista=rescate` con la lista de rescate encendida y el permiso, si no `/asistencia?vista=reportes`).

- [ ] **Step 1: E2E que falla** (se conservan los casos de descarga, permisos, error y desborde): el tablero muestra los mismos montos que responde la API; tocar una barra cambia la dirección, el título y los números, y "atrás" vuelve; recargar conserva el mes; `?mes=2019-01`, `?mes=9999-12` y `?mes=hola` muestran el mes en curso; con respuestas simuladas: 12 planes (8 y "Ver todos"), mes sin pagos ("Sin pagos en el mes"), gimnasio sin asistencia (no aparecen sus piezas), falla de la API con "Reintentar"; sin desborde a 360 px con un nombre de plan largo.
- [ ] **Step 2: implementar.**
- [ ] **Step 3: verificar** lint, tipos, formato y build del panel. Los E2E los corre la sesión principal.

### Task 3: Documentación y revisión final

- [ ] README ("Reportes en Excel" pasa a "Reportes") y "Estado del proyecto" de `CLAUDE.md`.
- [ ] Capturas en escritorio y celular, comparadas con la maqueta.
- [ ] Revisión de la rama completa, `format:check`, lint, tipos, tests, build y E2E.
