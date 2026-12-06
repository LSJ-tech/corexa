# RUT pendiente en la importación de socios — Plan de implementación

> **Para quien ejecute:** usar superpowers:subagent-driven-development (recomendado) o superpowers:executing-plans. Los pasos usan casillas (`- [ ]`).

**Meta:** importar socios con la celda de RUT vacía, dejarlos con un RUT provisorio que nunca se ve, y poder completarlo desde el panel.

**Arquitectura:** columna `socios.rut_pendiente` + RUT provisorio de la base (8 dígitos que empiezan con 8, dígito verificador incorrecto). La API entrega `rut: null` + `rutPendiente: true`. Una ruta propia completa el RUT. Aditivo: nada cambia para los socios que ya existen.

**Tecnología:** PostgreSQL (migración + funciones), Prisma 7, Fastify + Zod (`@corexa/shared`), Next.js (panel), Vitest, Playwright.

**Diseño:** `docs/superpowers/specs/2026-12-06-rut-pendiente-importacion.md` (aprobado). Manda sobre este plan.

## Restricciones globales

- `main` es producción (Gimnasio Cosmos). Rama de trabajo: `rut-pendiente-importacion`. Commit por tarea; push, PR y merge solo con todo en verde (autorizado para este proyecto).
- "Nuevo socio" (`POST /v1/socios`, `esquemaCrearSocio`) **sigue exigiendo RUT válido**. No se toca.
- El RUT provisorio **no sale de la base**: ninguna respuesta de la API, pantalla ni exportación lo muestra.
- Textos de interfaz en español, sin ternarios anidados, sin `==`, `pnpm lint --max-warnings 0`, `pnpm format`.
- PowerShell: `cd C:\Python\corexa; fnm env --use-on-cd | Out-String | Invoke-Expression` antes de usar `pnpm`. Integración: `$env:PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION='si'; cd apps/api; pnpm exec vitest run --config vitest.integracion.config.ts <archivo>`. Nunca dos suites de base de datos ni E2E a la vez.
- Editar archivos preservando BOM y saltos de línea. Docs por cambio: README + CLAUDE.md "Estado del proyecto" (Tarea 7).
- Modelos (regla del proyecto): leer con Haiku, programar con Sonnet, diseñar/revisar con Opus; pasar `model` explícito al delegar.

## Foco de revisión (lo que las pruebas del plan no cubren solas)

1. Subir dos veces el mismo archivo sin RUT no duplica socios (también bajo dos importaciones simultáneas del mismo gimnasio).
2. Una fila con RUT que coincide en nombre+apellido+teléfono con un socio pendiente da error y no crea nada.
3. El RUT provisorio no aparece en lista, ficha, búsqueda, exportaciones (socios, pagos, asistencia) ni en la auditoría.
4. Eliminar y restaurar un socio pendiente, incluida una fila de papelera creada **antes** de esta migración (sin la clave `rut_pendiente`).
5. Completar el RUT: ya completo, repetido, de otro gimnasio (RLS), dos pedidos simultáneos.

---

### Tarea 1: Base de datos

**Archivos:**
- Crear: `apps/api/prisma/migrations/20261214000000_rut_pendiente/migration.sql`
- Modificar: `apps/api/prisma/schema.prisma` (modelo `Socio`)
- Prueba: `apps/api/tests/integracion/gestion/socios-rut-pendiente-bd.test.ts`

**Interfaces:**
- Produce: columna `socios.rut_pendiente boolean NOT NULL DEFAULT false` (Prisma: `rutPendiente`); función SQL `generar_ruts_pendientes(p_cantidad integer) RETURNS text[]` ejecutable por `corexa_aplicacion`; `UPDATE("rut_pendiente")` concedido a `corexa_aplicacion` (`INSERT` ya es de toda la tabla).

- [ ] **Paso 1: escribir las pruebas (fallan).** En `socios-rut-pendiente-bd.test.ts` (conexión `conectarComoApp` y `conectarComoMigrador`, fábricas `crearGimnasioCompleto`, `crearSocio`):
  - `genera RUT provisorios únicos, con la forma 8NNNNNNN-D y dígito verificador incorrecto`: `SELECT generar_ruts_pendientes(50)` → 50 distintos, cada uno cumple `/^8\d{7}-[0-9K]$/` y `esRutValido(rut) === false`.
  - `rechaza una cantidad fuera de 1..2000` (0 y 2001 lanzan error).
  - `el CHECK rechaza rut_pendiente con un RUT real` (insert/update con `rutPendiente: true` y `rutFicticio()` falla; con un provisorio funciona).
  - `eliminar_datos_socio anonimiza y apaga rut_pendiente`: socio pendiente con un pago → `anonimizado`; la fila queda con `rut_pendiente = false` y RUT que empieza con 9.
  - `restaurar_socio devuelve rut_pendiente`: tras eliminar (anonimizado y borrado) y `restaurar_socio(papelera)`, el socio vuelve con su provisorio y `rut_pendiente = true`.
  - `restaura una papelera anterior a la migración`: quitar la clave `rut_pendiente` del JSON de `socios_papelera.socio` (con el migrador) y restaurar un socio *borrado* → vuelve con `rut_pendiente = false`.
- [ ] **Paso 2:** correr el archivo; Esperado: FALLA (la columna/función no existen).
- [ ] **Paso 3: migración.** Contenido: `ALTER TABLE socios ADD COLUMN rut_pendiente`; `CHECK socios_rut_pendiente_check (NOT rut_pendiente OR rut ~ '^8[0-9]{7}-[0-9K]$')`; `CREATE SEQUENCE socios_rut_pendiente_seq MINVALUE 1 MAXVALUE 9999999`; `generar_ruts_pendientes` (SECURITY DEFINER, `search_path = pg_catalog, public`, mismo cálculo de dígito que `_socio_rut_de_reemplazo()` pero con prefijo `8` y la secuencia nueva; error si `p_cantidad` fuera de 1..2000; `REVOKE ALL ... FROM PUBLIC; GRANT EXECUTE ... TO corexa_aplicacion`); `GRANT UPDATE ("rut_pendiente") ON socios TO corexa_aplicacion`. Reemplazar con `CREATE OR REPLACE` las dos funciones **tomando la definición vigente más reciente**: `eliminar_datos_socio` de `20261211000001_solicitudes_en_eliminacion_de_datos` (agregar `rut_pendiente = false` en el `UPDATE socios` de la anonimización) y `restaurar_socio` de `20261207000000_eliminar_datos_socio` (rama `anonimizado`: `rut_pendiente = coalesce(v_s.rut_pendiente, false)`; rama borrado: agregar `'rut_pendiente', coalesce((v_p.socio ->> 'rut_pendiente')::boolean, false)` al `jsonb_build_object`). Mantener los `REVOKE`/`GRANT` de ambas.
- [ ] **Paso 4:** `Socio` en `schema.prisma`: `rutPendiente Boolean @default(false) @map("rut_pendiente")` con comentario. `pnpm --filter @corexa/api generate`.
- [ ] **Paso 5:** correr el archivo de pruebas y `solicitudes-eliminar-datos.test.ts`, `socios-eliminar-datos-bd.test.ts`, `socios-papelera-purga.test.ts`; Esperado: todo PASA. Además `pnpm --filter @corexa/api db:drift`; Esperado: sin diferencias.
- [ ] **Paso 6: commit** `feat(bd): columna rut_pendiente, RUT provisorio y papelera`.

---

### Tarea 2: Esquemas compartidos

**Archivos:**
- Modificar: `packages/shared/src/esquemas/gestion.ts`, `packages/shared/src/esquemas/importaciones.ts`, `packages/shared/src/auditoria.ts`
- Prueba: `packages/shared/src/esquemas/gestion.test.ts` (o el archivo de pruebas de esquemas que ya existe; crearlo si no hay)

**Interfaces:**
- `esquemaSocioResumen`: `rut: z.string().nullable()` y `rutPendiente: z.boolean()` (los hereda `esquemaSocioDetalle`); `SocioResumen`/`SocioDetalle` cambian.
- `esquemaFiltrosSocios`: agrega `rutPendiente: z.enum(['si']).optional()`.
- `esquemaEditarSocio`: `rut` pasa a `esquemaRut.optional()` (la ruta decide si hace falta). `esquemaCrearSocio` **no cambia** (`rut: esquemaRut`).
- `esquemaCompletarRut = z.strictObject({ rut: esquemaRut })`; tipo `DatosCompletarRut`.
- `esquemaEliminarDatosSocio`: unión de `strictObject({ rut: esquemaRut })` y `strictObject({ nombreCompleto: z.string().trim().min(1).max(200) })`.
- `datosFila.rut` (importaciones): `z.string().nullable()`.
- `ACCIONES_AUDITORIA.SOCIO_RUT_COMPLETAR = 'socio.rut_completar'`.

- [ ] **Paso 1: pruebas (fallan):** `esquemaCrearSocio` rechaza un cuerpo sin `rut`; `esquemaEditarSocio` acepta un cuerpo sin `rut`; `esquemaCompletarRut` normaliza `'12.345.678-5'` a `'12345678-5'` y rechaza `'12.345.678-9'`; `esquemaEliminarDatosSocio` acepta `{rut}` y `{nombreCompleto}` pero no ambos ni vacío; `esquemaSocioResumen` acepta `rut: null` con `rutPendiente: true`.
- [ ] **Paso 2:** correr `pnpm --filter @corexa/shared exec vitest run`; Esperado: FALLA.
- [ ] **Paso 3:** implementar los cambios de la lista de Interfaces. Luego `pnpm typecheck` en todo el monorepo: los errores de tipos de `rut: string | null` marcan los consumidores (se arreglan en las tareas 4 a 6; en esta tarea solo se deja el compilador de `shared` en verde).
- [ ] **Paso 4:** las pruebas pasan. **Commit** `feat(shared): esquemas del RUT pendiente`.

---

### Tarea 3: Validación de la importación (lógica pura)

**Archivos:**
- Modificar: `apps/api/src/modules/importaciones/validar.ts`
- Prueba: `apps/api/tests/unit/importacion-validar.test.ts`

**Interfaces:**
- Consume: `esquemaRut`, `esquemaTelefono` de `@corexa/shared`.
- Produce: `claveDeSocio(nombre: string, apellido: string, telefono: string): string` (sin mayúsculas, tildes ni espacios repetidos; el teléfono ya en E.164) exportada.
- `ContextoImportacion` agrega `sociosExistentes: { clave: string; rutPendiente: boolean }[]` (se mantiene `rutsExistentes`).
- Una fila válida sin RUT devuelve `datos.rut === null`.

- [ ] **Paso 1: pruebas (fallan)**, en `importacion-validar.test.ts`:
  - `una celda de RUT vacía deja la fila válida con rut null` (el resto igual).
  - `un RUT mal escrito sigue siendo error` (no se confunde con vacío).
  - `sin RUT y mismo nombre, apellido y teléfono que un socio existente: estado existente` (con RUT o pendiente; sin tildes/mayúsculas).
  - `con RUT y misma clave que un socio pendiente: error en columna RUT con el mensaje "Ya existe este socio con RUT pendiente. Completa su RUT en el panel (Socios, Sin RUT)."`
  - `con RUT y misma clave que un socio que ya tiene RUT (y RUT distinto): se acepta` (conducta de hoy).
  - `dos filas sin RUT con la misma clave: ambas error "repetida"`; `una con RUT y otra sin RUT con la misma clave: ambas error`; `dos con RUT distinto y misma clave: ambas válidas`.
  - Los errores de otras columnas de una fila sin RUT se siguen informando.
- [ ] **Paso 2:** `pnpm --filter @corexa/api exec vitest run tests/unit/importacion-validar.test.ts`; Esperado: FALLA.
- [ ] **Paso 3:** implementar. `leerFila` ya no marca error por RUT vacío (`rut: string | null`); la clave solo se calcula si nombre, apellido y teléfono son válidos. La detección de repetidos por clave va junto a la de RUT repetido, y un socio ya existente se marca `existente` antes que el resto de errores (como hoy con RUT existente). Los mensajes de error son exactamente los de las pruebas.
- [ ] **Paso 4:** las pruebas pasan (también las antiguas del archivo: ajustar solo las que asumían RUT obligatorio). **Commit** `feat(importacion): filas sin RUT y repetidos por nombre y teléfono`.

---

### Tarea 4: Ruta de importación

**Archivos:**
- Modificar: `apps/api/src/modules/importaciones/rutas.ts`
- Prueba: `apps/api/tests/integracion/gestion/importaciones-rut-pendiente.test.ts` (reusar el patrón de `importaciones.test.ts`: `armarExcel`, `ENCABEZADOS`, `crearUsuarioConPassword`)

**Interfaces:**
- Consume: `validarImportacion` con `sociosExistentes` (Tarea 3), `generar_ruts_pendientes` (Tarea 1).
- `revisar(tx, filas)` arma `sociosExistentes` desde `tx.socio.findMany({ where: { eliminadoEn: null }, select: { nombre, apellido, telefono, rutPendiente } })` usando `claveDeSocio`.
- `crearSocios` pide `SELECT unnest(generar_ruts_pendientes(${n}::int))` solo para las filas con `rut === null`, las crea con `rutPendiente: true` y une las membresías por ese RUT interno.
- `guardarImportacion` toma `pg_advisory_xact_lock(hashtextextended('importacion:' || gimnasioId, 0))` antes de revisar (dos importaciones del mismo gimnasio se turnan).

- [ ] **Paso 1: pruebas (fallan):**
  - `importa una fila sin RUT: queda con rut_pendiente y RUT provisorio` (con el migrador se lee la fila: `rutPendiente === true`, `esRutValido(rut) === false`; su membresía existe).
  - `la vista previa informa la fila sin RUT con datos.rut null` y no altera `resumen`.
  - `subir el mismo archivo dos veces: la segunda vez todas son "existentes" y no se crea nada`.
  - `dos importaciones simultáneas del mismo archivo: queda un solo socio por fila` (`Promise.all` de dos confirmaciones; una responde 409 por la revisión cambiada o ambas OK, pero nunca duplicados).
  - `una fila con RUT que coincide con un socio pendiente da error y no se importa`.
  - `mezcla de filas con y sin RUT importa todas las válidas`.
  - `la auditoría de la importación no contiene RUT` (solo ids).
- [ ] **Paso 2:** correr el archivo; Esperado: FALLA.
- [ ] **Paso 3:** implementar. Si falla la unicidad (`esViolacionDeUnicidad`) se mantiene el mensaje actual.
- [ ] **Paso 4:** correr el archivo nuevo y `importaciones.test.ts`; Esperado: PASAN. **Commit** `feat(importacion): crear socios con RUT pendiente`.

---

### Tarea 5: API de socios

**Archivos:**
- Modificar: `apps/api/src/modules/socios/consultas.ts`, `apps/api/src/modules/socios/rutas.ts`, `apps/api/src/modules/socios/eliminar-datos.ts`, `apps/api/src/modules/exportaciones/libro.ts`
- Crear: `apps/api/src/modules/socios/completar-rut.ts` (función `completarRut`)
- Prueba: `apps/api/tests/integracion/gestion/socios-rut-pendiente.test.ts`

**Interfaces:**
- `FilaSocio`/`aResumen` (consultas): `rut: string | null` y `rutPendiente: boolean`; si `rut_pendiente`, el SQL entrega `rut` como `NULL` (`CASE WHEN s.rut_pendiente THEN NULL ELSE s.rut END AS "rut"`) y `s.rut_pendiente AS "rutPendiente"`. `listarSocios` aplica `filtros.rutPendiente === 'si'` y la búsqueda por RUT nunca coincide con el provisorio (`AND NOT s.rut_pendiente` en esas dos condiciones).
- `completarRut(tx: ClienteTx, p: { socioId: string; rut: string; gimnasioId: string; usuarioId: string }): Promise<void>`: bloquea la fila (`FOR UPDATE`), 404 si no existe o está eliminado, 409 "Este socio ya tiene su RUT." si no estaba pendiente, guarda `rut` y `rutPendiente: false`, audita `SOCIO_RUT_COMPLETAR` con `{ socioId }` (sin RUT). Unicidad: 409 "Ya existe un socio con ese RUT en este gimnasio.".
- Ruta `PUT /v1/socios/:id/rut` (permiso `socios.gestionar`), cuerpo `esquemaCompletarRut`, responde `{ socio: SocioDetalle }`.
- `PUT /v1/socios/:id`: si el socio no está pendiente, `rut` es obligatorio (400 en `rut`: "El RUT es obligatorio."); si está pendiente, `rut` no debe venir (400: "Completa el RUT con el botón Completar RUT.").
- `eliminarDatosDeSocio`: si el socio está pendiente exige `nombreCompleto` igual (sin mayúsculas/tildes/espacios repetidos) a "nombre apellido"; si no está pendiente exige `rut` como hoy. Error 400 en el campo correspondiente.
- Exportaciones (`filasDeSocios`, `filasDePagos`, `filasDeAsistencia`): celda de RUT en blanco para socios pendientes (`s.rut_pendiente`).

- [ ] **Paso 1: pruebas (fallan):**
  - Lista y ficha: socio pendiente devuelve `rut: null`, `rutPendiente: true`; el filtro `rutPendiente=si` lista solo esos; buscar el texto del provisorio no encuentra nada; buscar por nombre sí.
  - Exportación de socios, pagos y asistencia: la celda RUT queda vacía para el pendiente y con el RUT formateado para los demás (leer el Excel con `leerExcel`).
  - `PUT /:id/rut`: completa (200, `rutPendiente: false`, RUT guardado normalizado); RUT repetido → 409; socio ya completo → 409; socio de otro gimnasio → 404; sin permiso → 403; dos pedidos simultáneos con RUT distintos → uno 200 y otro 409; el registro de auditoría no contiene el RUT.
  - `PUT /:id` en pendiente: editar teléfono sin `rut` → 200 y sigue pendiente; con `rut` → 400. En no pendiente: sin `rut` → 400.
  - Eliminar datos de pendiente: con `nombreCompleto` correcto → resultado; incorrecto → 400; con `rut` → 400.
  - `POST /v1/socios` sin RUT sigue dando 400.
- [ ] **Paso 2:** correr el archivo; Esperado: FALLA.
- [ ] **Paso 3:** implementar. `pnpm typecheck` debe quedar limpio en `apps/api`.
- [ ] **Paso 4:** correr el archivo nuevo, `gestion.test.ts`, `exportaciones.test.ts`, `socios-eliminar-datos.test.ts`, `solicitudes-eliminar-datos.test.ts`; Esperado: PASAN (ajustar solo lo que asumía `rut: string`). **Commit** `feat(socios): completar RUT, filtro y exportaciones con RUT pendiente`.

---

### Tarea 6: Panel

**Archivos:**
- Modificar: `apps/admin/src/app/(panel)/socios/page.tsx`, `apps/admin/src/app/(panel)/socios/[id]/page.tsx`, `apps/admin/src/app/(panel)/socios/importar/page.tsx`, `apps/admin/src/components/formulario-socio.tsx`, `apps/admin/src/components/socios/eliminar-datos.tsx`
- Crear: `apps/admin/src/components/socios/completar-rut.tsx`

**Interfaces:**
- `CompletarRut({ socio: Pick<SocioResumen,'id'|'nombre'|'apellido'>, alCompletar: () => void })`: botón "Completar RUT" que abre un `Dialogo` con un solo campo (`Entrada` "RUT", validado con `esquemaCompletarRut`) y envía `PUT /v1/socios/:id/rut`; errores de la API con `erroresDeApi`. Foco y estados como los otros diálogos (`eliminar-datos.tsx`).
- Lista: donde hoy se muestra `formatearRut(socio.rut)`, si `socio.rutPendiente` se muestra la etiqueta "RUT pendiente" y el botón `CompletarRut` (con `relative z-10` para no quedar bajo el enlace de la fila); nuevo `Selector` "RUT" con "Todos" / "Sin RUT" que fija `rutPendiente=si` en la consulta; aviso sobre la lista "N socios sin RUT" cuando el filtro está activo y `total > 0`.
- Ficha: `RUT {formatearRut(socio.rut)}` solo si hay RUT; si está pendiente, aviso "Falta el RUT de este socio" con `CompletarRut`.
- `FormularioSocio` (edición): no muestra ni envía `rut` si `socio.rutPendiente`. Alta: sin cambios.
- `EliminarDatosSocio`: si el socio está pendiente, pide escribir "nombre apellido" (comparación igual que la API) en vez del RUT y envía `{ nombreCompleto }`.
- Importar: el texto del paso 1 dice que el RUT es opcional y que los socios sin RUT quedan con "RUT pendiente"; `datosDeFila` muestra "RUT pendiente" si `datos.rut === null`; en "Se importarán" una nota con "N quedarán con RUT pendiente" (calculada con las filas).

- [ ] **Paso 1:** como el panel no tiene corredor unitario, las pruebas son el E2E de la Tarea 7. En esta tarea: implementar y dejar `pnpm --filter @corexa/admin typecheck` y `lint --max-warnings 0` en verde.
- [ ] **Paso 2:** revisar a mano en el navegador (escritorio y 390 px): lista con pendientes, diálogo, ficha, importar con una fila sin RUT; Esperado: sin textos cortados y sin que el botón quede bajo el enlace de la fila.
- [ ] **Paso 3: commit** `feat(panel): RUT pendiente en lista, ficha, importación y eliminación`.

---

### Tarea 7: E2E, documentación y cierre

**Archivos:**
- Crear: `apps/admin/e2e/rut-pendiente.spec.ts`
- Modificar: `apps/admin/playwright.config.ts` (agregar el spec al proyecto "celular" si corresponde, como `solicitudes-planes`), `README.md`, `CLAUDE.md` ("Estado del proyecto" únicamente)

- [ ] **Paso 1: E2E (falla antes de implementar la Tarea 6; si ya está hecha, debe pasar):** importar un Excel (armado en el test) con dos filas sin RUT y una con RUT → la vista previa dice "2 quedarán con RUT pendiente" → confirmar → en Socios aparecen "RUT pendiente" → filtrar "Sin RUT" muestra 2 → completar el RUT de uno desde el diálogo (RUT repetido muestra el error) → desaparece la etiqueta y el filtro muestra 1 → en la ficha del que sigue pendiente aparece "Falta el RUT de este socio" → eliminar sus datos con su nombre completo.
- [ ] **Paso 2:** correr el E2E solo, luego la suite E2E completa (escritorio y celular); Esperado: PASA.
- [ ] **Paso 3: documentación.** README: sección de importación (RUT opcional, qué es "RUT pendiente", cómo completarlo, que "Nuevo socio" lo exige) y la lista de roles/permisos si cambia algo. CLAUDE.md: línea en "Estado del proyecto".
- [ ] **Paso 4: verificación final** (todo en verde): `pnpm typecheck`, `pnpm lint`, `pnpm format --check`, unitarios, integración completa, E2E, build, `db:drift`.
- [ ] **Paso 5: commit** `docs: RUT pendiente en el README y el estado del proyecto` y cierre de la rama: push, PR, CI en verde, merge a `main` y verificación del despliegue en Render (API y panel) antes de que Cosmos suba su archivo.
