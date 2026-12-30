# Informe del mes en Excel (etapa 1): plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que el administrador y el staff descarguen un Excel del mes con resumen, gráficos, pagos, deuda y asistencia.

**Architecture:** las consultas (`informe-datos.ts`) entregan un objeto simple; el armado del libro (`informe.ts`) es puro y se prueba sin base; las piezas de Excel (`hojas.ts`, `graficos.ts`) las comparten el informe y los dos Excel que ya existen. El panel solo elige el mes y descarga.

**Tech Stack:** el del repositorio (`write-excel-file` 4.1.1, `read-excel-file` en las pruebas). Sin dependencias, migraciones ni variables nuevas.

**Spec:** `docs/superpowers/specs/2026-12-29-informe-del-mes-design.md` (aprobada el 2026-12-29).

**Rama:** `informe-mes`, sobre `tabla-planes` (PR #77).

## Global Constraints

- Permiso `reportes.ver`. Todo pasa por `enContexto` y RLS; sin gimnasio en la sesión, 403.
- Auditoría `exportacion.informe` con `{ mes, pagos, porCobrar, ingresos }`, solo cantidades. Nunca nombres, teléfonos ni montos.
- El informe no lleva RUT, correo ni fecha de nacimiento. Cabecera `cache-control: no-store`.
- El texto se escribe siempre como texto: "=1+1" en un nombre no es una fórmula. No se escribe ninguna fórmula en el libro.
- Fechas: `Date` a medianoche UTC con formato `dd-mm-yyyy`. Montos: número con formato `"$"#,##0`.
- Los Excel de socios, pagos y asistencia conservan sus columnas, su orden y su encabezado en la fila 1.
- Colores del informe: `#1E1B4B` títulos, `#7C3AED` y `#5B21B6` gráficos, `#F5F3FF` fondo de tarjetas, `#6B7280` notas.
- Repositorio público: solo datos ficticios. Las pruebas no dependen de la hora real salvo donde ya se usa `hoyEnChile()`.

## Review Focus

1. **Gimnasio nuevo o mes sin pagos:** el archivo abre, dice "Sin pagos en el mes", no dibuja gráficos vacíos y la variación no es "Infinity" (Task 3).
2. **Un plan con `&`, `<`, comillas o emoji en el nombre:** el gráfico queda en XML válido (Task 2).
3. **Más de 10 planes:** el gráfico muestra los 10 mayores y la tabla, todos (Task 3).
4. **Mes en curso contra el mes anterior más corto o más largo:** compara los mismos días, sin saltarse ni repetir (Task 3).
5. **Un pago anulado:** no suma en Resumen, en gráficos ni en la columna Monto (Task 3).

---

### Task 1: Mes del informe y acción de auditoría

**Files:** Create `packages/shared/src/esquemas/reportes.ts`, `packages/shared/src/esquemas/reportes.test.ts`. Modify `packages/shared/src/index.ts`, `packages/shared/src/auditoria.ts`.

**Produces:**
- `esquemaMesInforme` (`z.strictObject({ mes })`, `mes: string` `AAAA-MM`, de `2020-01` al mes en curso de Chile). Mensaje: `Elige un mes que ya haya empezado.`
- `mesesDeInforme(hoy: FechaISO): string[]`: 24 meses `AAAA-MM`, el actual primero.
- `ACCIONES_AUDITORIA.EXPORTACION_INFORME = 'exportacion.informe'`.

- [ ] **Step 1: pruebas que fallan.** Acepta el mes en curso y `2020-01`; rechaza el mes siguiente, `2019-12`, `2026-13`, `2026-1`, vacío y un campo de más; `mesesDeInforme('2027-01-05')` parte en `2027-01`, sigue `2026-12` y termina en `2025-02`.
- [ ] **Step 2: implementar y verificar** con `pnpm --filter @corexa/shared test` y `build`.
- [ ] **Step 3: commit.**

### Task 2: Piezas de Excel y los dos Excel que ya existen

**Files:** Create `apps/api/src/modules/exportaciones/hojas.ts`, `apps/api/src/modules/exportaciones/graficos.ts`, `apps/api/tests/unit/exportaciones-hojas.test.ts`, `apps/api/tests/unit/exportaciones-graficos.test.ts`. Modify `apps/api/src/modules/exportaciones/libro.ts` y las pruebas de integración que leen esos Excel.

**Produces:**
- En `hojas.ts`:
  - `type Valor = string | number | Date | null`; `interface Columna { titulo: string; tipo?: 'texto' | 'fecha' | 'pesos' | 'numero'; ancho?: number }`; `FORMATO_FECHA`, `FORMATO_PESOS`.
  - `interface HojaExcel { hoja: Sheet; filtro: string | null }` (el tipo de hoja de `write-excel-file/node`).
  - `hojaDeDatos(p: { nombre: string; columnas: Columna[]; filas: Valor[][]; cabecera?: SheetData; tachadas?: ReadonlySet<number> }): HojaExcel`: `cabecera` son filas sobre los títulos; títulos en negrita con fondo `#F5F3FF`; encabezado fijo hasta la fila de títulos; `filtro` cubre títulos y filas (`A1:M9`); `tachadas` son índices de `filas` en gris y tachadas.
  - `escribirLibro(hojas: HojaExcel[], features?: Feature[]): Promise<Buffer>`: agrega los filtros (`<autoFilter ref>` en su lugar del XML) y el ajuste de impresión al ancho.
- En `graficos.ts`:
  - `interface Grafico { titulo: string; serie: string; direccion: 'columnas' | 'barras'; color: string; etiquetas: string[]; valores: number[]; rangoEtiquetas: string; rangoValores: string; formato: string; columna: number; fila: number; ancho: number; alto: number }` (posición en celdas desde 0; tamaño en píxeles).
  - `graficosEnHoja(indiceHoja: number, graficos: readonly Grafico[]): Feature`.
- `libro.ts` conserva `libroExcel`, `libroDeAsistencia`, `filasDeAsistencia` y `datosDeExportacion` con las mismas firmas hacia `rutas.ts`.

- [ ] **Step 1: pruebas que fallan.** Leyendo el buffer con `read-excel-file/node`: las fechas vuelven como `Date`, los montos como número, "=1+1" como texto. Descomprimiendo el `.xlsx`: hay un `<autoFilter ref="A1:C3"/>` justo después de `</sheetData>`, `ySplit` en la fila de títulos, con `cabecera` de 3 filas el filtro parte en `A4`; sin filas el filtro es solo la de títulos. Gráficos: con `Plan "A" & <B> 💪` y un carácter de control, `chart1.xml` es XML bien formado y trae el texto escapado; dos gráficos escriben `chart1.xml` y `chart2.xml` con sus relaciones y tipos de contenido; una lista vacía no agrega ninguna parte.
- [ ] **Step 2: implementar.** El código de la prueba desechable (`spike-excel/spike.mjs`) muestra el XML que Excel 16 acepta. La etiqueta de valor de las barras no puede quedar encima de la barra: `dLblPos` `outEnd` y el máximo del eje en 1,2 veces el mayor valor.
- [ ] **Step 3: pasar los dos Excel existentes** a `hojaDeDatos`, con anchos según el contenido, y poner al día las pruebas que esperaban fechas como texto.
- [ ] **Step 4: verificar** `pnpm --filter @corexa/api test`, lint, tipos y las pruebas de integración tocadas.
- [ ] **Step 5: commit.**

### Task 3: Datos, libro y ruta del informe

**Files:** Create `apps/api/src/modules/exportaciones/informe-datos.ts`, `apps/api/src/modules/exportaciones/informe.ts`, `apps/api/tests/unit/exportaciones-informe.test.ts`, `apps/api/tests/integracion/gestion/informe-del-mes.test.ts`. Modify `apps/api/src/modules/exportaciones/rutas.ts`, `apps/api/src/modules/dashboard/consultas.ts` (solo exportar o parametrizar lo que se reutiliza).

**Consumes:** Task 1 y Task 2; `reporteDeAsistencia`, `deudaDeFila`, `contarPorEstado`, `variacionPorcentual`, `mismoDiaDelMesAnterior`, `sumarMeses`.

**Produces:**
- `interface DatosInforme`:
  - `gimnasio: string; mes: FechaISO; desde: FechaISO; hasta: FechaISO; hoy: FechaISO; enCurso: boolean` (`mes` es el primer día)
  - `cobrado: { monto: number; pagos: number; anulados: number; anterior: number; variacion: number | null }`
  - `porMes: { mes: FechaISO; monto: number }[]` (6, el último es el elegido)
  - `porMedio: { medio: string; monto: number }[]`, `porPlan: { plan: string; pagos: number; monto: number }[]` (mayor a menor)
  - `socios: { activos: number; alDia: number; porVencer: number; vencidos: number; morosos: number; nuevos: number }`
  - `pagos: { fecha: Date; nombre: string; apellido: string; plan: string; medio: string; referencia: string | null; registradoPor: string; monto: number; anulado: boolean; motivoAnulacion: string | null }[]`
  - `porCobrar: { nombre: string; apellido: string; telefono: string | null; plan: string; estado: 'vencido' | 'moroso'; vencimiento: Date; diasAtraso: number; meses: number; total: number }[]` (`meses` son las cuotas que debe)
  - `asistencia: Pick<ReporteAsistencia, 'porDia' | 'porHora' | 'sinVenir'> | null`
- `datosDelInforme(tx: ClienteTx, p: { gimnasioId: string; mes: string; ahora: Date }): Promise<DatosInforme>`
- `libroDelInforme(datos: DatosInforme): Promise<Buffer>` (pura)
- `GET /v1/exportaciones/informe?mes=AAAA-MM` → `informe-AAAA-MM.xlsx`

- [ ] **Step 1: pruebas unitarias del libro que fallan** (datos escritos a mano, sin base): los nombres de las hojas con y sin asistencia; las tarjetas y sus notas (`+11,3 % que noviembre`, `-5 % que los mismos días de noviembre`, `Sin cobros en noviembre para comparar`); un anulado con Monto vacío y Monto anulado lleno, y la suma de Monto igual al total; 12 planes: 12 en la tabla y 10 en el gráfico; mes sin pagos: "Sin pagos en el mes" y ningún gráfico de ese mes; "=1+1" como nombre y como plan; cada rango de un gráfico apunta a celdas cuyo contenido coincide con sus etiquetas y valores.
- [ ] **Step 2: implementar `informe.ts`** según las secciones Hoja Resumen, Pagos, Por cobrar y Asistencia de la spec.
- [ ] **Step 3: pruebas de integración que fallan:** dos gimnasios con datos (nada del otro aparece en el archivo); entrenador 403, staff 200, sin sesión 401; `mes` futuro, mal escrito o ausente 400; pagos del primer y del último día entran y los de al lado no; un anulado no suma; mes en curso comparado con los mismos días del anterior; un moroso con precio especial debe lo mismo que en `/v1/dashboard`; el total por cobrar es igual a `renovacionesPendientes.monto` del Dashboard; por vencer no aparece; gimnasio sin ingresos no trae la hoja Asistencia; la auditoría es exactamente `{ mes, pagos, porCobrar, ingresos }`.
- [ ] **Step 4: implementar `informe-datos.ts` y la ruta.** Consultas en serie (una sola conexión).
- [ ] **Step 5: verificar** unitarias, integración de `exportaciones`, `dashboard` y `asistencia-reportes`, lint y tipos; y abrir un libro de muestra en Excel real.
- [ ] **Step 6: commit.**

### Task 4: Página Reportes

**Files:** Create `apps/admin/src/app/(panel)/reportes/page.tsx`, `apps/admin/src/components/reportes/informe-del-mes.tsx`, `apps/admin/e2e/reportes.spec.ts`. Modify `apps/admin/src/lib/navegacion.ts`, `apps/admin/playwright.config.ts` (`TAMBIEN_EN_CELULAR`), `apps/admin/e2e/asistencia.spec.ts` (el enlace "Reportes" de la pestaña ahora se busca dentro de "Vistas de asistencia").

**Consumes:** `mesesDeInforme` y la ruta de la Task 3.

- [ ] **Step 1: E2E que falla:** el administrador entra por el menú a Reportes, elige el mes anterior y descarga `informe-AAAA-MM.xlsx`; el staff ve la entrada y descarga; el entrenador no la ve y, si escribe la dirección, no ve el botón; si la API falla se avisa y el botón vuelve a servir; sin desborde a 360 px.
- [ ] **Step 2: implementar.** Encabezado "Reportes"; tarjeta "Informe del mes" con el selector de mes (el actual dice "diciembre de 2026 (en curso)"), el botón **Descargar informe**, qué trae cada hoja y la nota de que activos, morosos y deuda son de hoy.
- [ ] **Step 3: verificar** lint, tipos, build del panel y los E2E `reportes`, `asistencia`, `rescate` y `panel` en escritorio y celular.
- [ ] **Step 4: commit.**

### Task 5: Documentación y revisión final

- [ ] README (reportes y exportaciones) y "Estado del proyecto" de `CLAUDE.md`.
- [ ] Revisión de la rama completa, `format:check`, lint, tipos, tests y build.
