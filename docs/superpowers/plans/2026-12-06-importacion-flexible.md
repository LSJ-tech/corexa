# Importación flexible (Entrega 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que un gimnasio pueda importar socios que solo traen el nombre y completar el resto después en el panel.

**Architecture:** `socios.telefono` pasa a aceptar `NULL` y `socios.apellido` texto vacío; el tipo cambia en `@corexa/shared` y el compilador señala cada consumidor. La importación deja de exigir apellido, teléfono, plan y vencimiento, y reconoce repetidos comparando personas en vez de una clave fija. "Asignar plan" muestra el vencimiento antes de guardar.

**Tech Stack:** pnpm + Turborepo, Fastify + Zod + Prisma 7 + PostgreSQL (RLS), Next.js, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-06-importacion-flexible-y-cambio-de-plan-design.md` (solo la Entrega 1; "Cambiar plan" tendrá su propio plan)

## Global Constraints

- Rama `importacion-flexible`. `main` es producción: nada se sube, fusiona ni publica sin OK explícito del dueño.
- En el Excel solo el **Nombre** es obligatorio. RUT, Apellido, Teléfono, Correo, Plan y Fecha de vencimiento pueden ir vacíos; Plan y Fecha de vencimiento van los dos o ninguno.
- "Nuevo socio" (`esquemaCrearSocio`) sigue exigiendo RUT, apellido y teléfono.
- Al editar, un apellido o teléfono que ya existe no se puede borrar; uno que falta puede seguir faltando.
- Teléfono ausente es `null`; apellido ausente es `''`. Sin teléfono se muestra "Sin teléfono" y no hay WhatsApp.
- El RUT provisorio no sale de la base (no cambia).
- Antes de cada commit: sin secretos, `.env` ni datos personales. `Gimnasio_cosmos/` tiene datos reales: no se copia, no se imprime su contenido, no entra al repo.
- Las pruebas de integración y E2E reinician la base local `corexa_test` y piden el consentimiento del dueño en esa sesión. Nunca dos suites de base o E2E a la vez.
- Después de cambiar `packages/shared`: `pnpm --filter @corexa/shared build`.
- Commits terminan con la línea `Co-Authored-By` de la sesión. En `CLAUDE.md` solo se edita "Estado del proyecto".

## Review Focus

1. Celda de teléfono con solo espacios: cuenta como vacía. Con texto como "no tiene" o "-": error que nombra la fila, no se descarta en silencio (Task 2).
2. Subir dos veces el mismo archivo incompleto: la segunda no crea a nadie (Task 2).
3. Completar el teléfono en el panel y volver a subir el archivo original: el socio se informa como existente (Task 2).
4. Editar el correo de un socio importado sin apellido ni teléfono: se guarda sin obligar a completarlos (Task 1).
5. Un moroso sin teléfono ni apellido: Morosos, "por cobrar" y la exportación responden, no fallan con error 500 (Task 1).

---

### Task 1: Teléfono y apellido opcionales (base, API de socios y panel)

**Files:**
- Create: `apps/api/prisma/migrations/20261215000000_datos_opcionales_socio/migration.sql`
- Create: `apps/api/tests/integracion/gestion/socios-datos-opcionales.test.ts`
- Modify: `apps/api/prisma/schema.prisma` (model `Socio`)
- Modify: `packages/shared/src/telefono.ts`, `packages/shared/src/telefono.test.ts`
- Modify: `packages/shared/src/esquemas/gestion.ts` (`camposSocio`, `validarConsentimientos`, `esquemaEditarSocio`, respuestas con `telefono`)
- Modify: `apps/api/src/modules/socios/rutas.ts` (edición), `socios/consultas.ts`, `morosos/consultas.ts`, `dashboard/consultas.ts`, `exportaciones/libro.ts` (tipos), `recordatorios/enviar.ts` (`elegirDestinos`)
- Modify: `apps/api/src/modules/importaciones/rutas.ts` (solo lo necesario para que compile; Task 2 lo reemplaza)
- Modify: `apps/admin/src/components/formulario-socio.tsx`, `components/boton-whatsapp.tsx`, `app/(panel)/morosos/page.tsx`, `app/(panel)/socios/page.tsx`, `app/(panel)/socios/[id]/page.tsx`

**Interfaces:**
- Produces: `textoTelefono(telefono: string | null): string` en `@corexa/shared` (`'Sin teléfono'` o `formatearTelefono`). `esCelular` no cambia: cada llamador descarta `null` antes.
- Produces: `telefono: string | null` en `esquemaSocioResumen`, morosos y por cobrar; en `esquemaEditarSocio`, `telefono: esquemaTelefono.nullable()` y `apellido` de 0 a 80 caracteres.

- [ ] **Step 1: Escribir las pruebas que fallan**

En `telefono.test.ts`:

```ts
it('textoTelefono dice cuando no hay', () => {
  expect(textoTelefono(null)).toBe('Sin teléfono');
  expect(textoTelefono('+56912345678')).toBe('+56 9 1234 5678');
});
```

`socios-datos-opcionales.test.ts` (andamiaje como `socios-rut-pendiente.test.ts`; los socios incompletos se crean con `migrador.prisma.socio.create` con `apellido: ''`, `telefono: null`):

```ts
it('la base guarda un socio solo con nombre', ...)            // create resuelve
it('la base no acepta WhatsApp sin teléfono', ...)            // aceptaWhatsapp: true + aceptaWhatsappEn → rejects /socios_whatsapp_check/
it('la base sigue exigiendo el nombre', ...)                  // nombre: ' ' → rejects /socios_nombre_check/
it('editar otro dato no obliga a completar apellido ni teléfono', ...)
  // PUT /v1/socios/:id con apellido '', telefono null, email 'a@example.com' → 200; socio.telefono null
it('no deja borrar un apellido o un teléfono que ya existen', ...)
  // sobre un socio completo: apellido '' → 400, detalle { campo: 'apellido', mensaje: 'El apellido es obligatorio.' }
  //                          telefono null → 400, detalle { campo: 'telefono', mensaje: 'El teléfono es obligatorio.' }
it('Nuevo socio los sigue exigiendo', ...)                    // POST /v1/socios sin apellido o con telefono null → 400
it('un moroso sin teléfono ni apellido aparece en morosos, por cobrar y la exportación', ...)
  // con membresía vencida hace 60 días: GET /v1/morosos, /v1/dashboard/por-cobrar y /v1/exportaciones/socios → 200;
  // los dos primeros devuelven telefono null
it('eliminar sus datos se confirma solo con el nombre si tiene el RUT pendiente', ...)
  // rutPendiente true (RUT de generar_ruts_pendientes), apellido '': confirmar con { nombreCompleto: 'Ana' } → 200,
  // y restaurar_socio sobre su fila de la papelera devuelve 'restaurado'
```

- [ ] **Step 2: Correr y ver que fallan**

Run: `pnpm --filter @corexa/shared test` y `pnpm --filter @corexa/api test:integracion socios-datos-opcionales`
Expected: FAIL (`textoTelefono` no existe; la base rechaza `telefono` nulo).

- [ ] **Step 3: Migración y modelo**

```sql
ALTER TABLE "socios" ALTER COLUMN "telefono" DROP NOT NULL;
ALTER TABLE "socios" DROP CONSTRAINT "socios_nombre_check";
ALTER TABLE "socios" ADD CONSTRAINT "socios_nombre_check"
  CHECK (btrim("nombre") <> '' AND ("apellido" = '' OR btrim("apellido") <> ''));
ALTER TABLE "socios" DROP CONSTRAINT "socios_whatsapp_check";
ALTER TABLE "socios" ADD CONSTRAINT "socios_whatsapp_check"
  CHECK (NOT "acepta_whatsapp" OR
    ("acepta_whatsapp_en" IS NOT NULL AND "telefono" IS NOT NULL AND "telefono" LIKE '+569%'));
```

`socios_telefono_check` ya deja pasar `NULL`. En el modelo: `telefono String?`. Luego `pnpm --filter @corexa/api generate`.

- [ ] **Step 4: Esquemas compartidos y `textoTelefono`**

`validarConsentimientos` recibe `telefono: string | null` y rechaza WhatsApp si es `null` o no es celular, con el mensaje actual. `camposSocio` no cambia; `esquemaEditarSocio` sobrescribe `apellido` y `telefono`. Compilar shared.

- [ ] **Step 5: API**

En `socios/rutas.ts`, junto a `exigirRutDeEdicion`: `exigirDatosDeEdicion(actual: { apellido: string; telefono: string | null }, datos: { apellido: string; telefono: string | null }): void`, con los mensajes y campos de la prueba. En los demás archivos, solo ajustar tipos y descartar `null` antes de `esCelular`.

- [ ] **Step 6: Panel**

- `formulario-socio.tsx`: al **editar**, teléfono en blanco se envía como `null`; en el alta se envía como hoy.
- Lista, ficha y morosos muestran `textoTelefono`; en morosos, sin teléfono no hay enlace `tel:` (solo el texto).
- `BotonWhatsapp`: sin teléfono no muestra nada.

- [ ] **Step 7: Verificar**

Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm --filter @corexa/api db:drift`
Run: `pnpm --filter @corexa/api test:integracion`
Expected: todo en verde; `db:drift` sin diferencias.

- [ ] **Step 8: Commit** (incluye los dos documentos de `docs/superpowers/`)

`git commit -m "feat: teléfono y apellido opcionales en los socios"`

---

### Task 2: La importación acepta filas con solo el nombre

**Files:**
- Modify: `apps/api/src/modules/importaciones/validar.ts`, `importaciones/rutas.ts`
- Modify: `packages/shared/src/esquemas/importaciones.ts` (`datosFila.telefono` nullable; comentario de `planId`)
- Modify: `apps/admin/src/app/(panel)/socios/importar/page.tsx`
- Test: `apps/api/tests/unit/importacion-validar.test.ts`, `apps/api/tests/integracion/gestion/importaciones.test.ts`

**Interfaces:**
- Consumes: `telefono: string | null`, `apellido: ''` (Task 1).
- Produces: en `validar.ts`, `interface Persona { nombre: string; apellido: string; telefono: string | null }`, `esLaMismaPersona(a: Persona, b: Persona): boolean`, y `ContextoImportacion.sociosExistentes: (Persona & { rutPendiente: boolean })[]`. Desaparece `claveDeSocio`.

- [ ] **Step 1: Escribir las pruebas que fallan** (unitarias)

Cambiar el `contexto` a `sociosExistentes: [{ nombre: 'José', apellido: 'Núñez', telefono: '+56911112222', rutPendiente: false }, { nombre: 'Rosa', apellido: 'Díaz', telefono: '+56933334444', rutPendiente: true }]`. Quitar de `errores por columna` los casos 'teléfono vacío', 'plan vacío' y 'fecha vacía' (los dos últimos pasan a la prueba de "uno sin el otro"). Reemplazar las dos pruebas de inactivos sin plan por:

```ts
const VACIA = { RUT: null, Apellido: null, Teléfono: '   ', Correo: null, Plan: null,
  'Fecha de vencimiento': null, 'Acepta WhatsApp': null };

it('una fila con solo el nombre es válida', () => {
  expect(primera(VACIA)).toMatchObject({ estado: 'valida', errores: [],
    datos: { apellido: '', telefono: null, planId: null, plan: null, vencimiento: null, activo: true } });
});
it.each([['Plan', { Plan: null }], ['Fecha de vencimiento', { 'Fecha de vencimiento': null }]])
  ('sin %s pero con el otro es error en esa columna', ...)   // errores: solo esa columna
it.each(['no tiene', '-'])('un teléfono escrito como %j es error, no vacío', ...)  // columnas ['Teléfono']
it('aceptar WhatsApp sin teléfono es error', ...)
  // errores: [{ columna: 'Acepta WhatsApp', mensaje: 'Para aceptar avisos por WhatsApp, ingresa un celular.' }]

it.each<[string, Persona, Persona, boolean]>([...])('esLaMismaPersona: %s', ...)
  // ('Ana','Pérez','+56911111111') contra:
  //   igual con tildes y mayúsculas distintas → true
  //   otro teléfono → false
  //   sin teléfono, mismo apellido → true        (en cualquiera de los dos lados)
  //   sin teléfono, sin apellido → false
  //   mismo teléfono, sin apellido → true        (en cualquiera de los dos lados)
  // ('Ana','',null) contra ('Ana','',null) → true; contra ('Ana','Pérez',null) → false
```

En 'la misma persona dos veces en el archivo', el mensaje pasa a:
`Socio repetido en las filas ${filas}. Si es la misma persona, deja una sola fila; si son dos, escribe el teléfono de cada una.`
y se agrega el caso "una sin teléfono y otra con teléfono, mismo nombre y apellido: ambas en error".

En integración (`importaciones.test.ts`):

```ts
it('importa filas con solo el nombre y subirlas de nuevo no crea a nadie', ...)
  // dos filas incompletas distintas → 201, socios con telefono null, apellido '', sin membresías;
  // segunda vista previa: { validas: 0, errores: 0, existentes: 2 }
it('si después se completa el teléfono, el archivo original sigue reconociendo al socio', ...)
  // update telefono en la base → vista previa existentes: 1
```

- [ ] **Step 2: Correr y ver que fallan**

Run: `pnpm --filter @corexa/api test importacion-validar`
Expected: FAIL (`esLaMismaPersona` no existe; filas vacías dan error).

- [ ] **Step 3: Implementar la validación**

En `leerFila`: apellido vacío da `''` (con texto, las reglas actuales de `leerNombre`); teléfono vacío da `null`; `sinPlan` = Plan y Fecha vacíos, sin mirar `activo`. Distinguir "vacío" de "inválido" con `estaVacia`.

La comparación (nombre y apellido pasan por `normalizarNombre`):

```ts
mismoNombre && (a.telefono && b.telefono
  ? a.telefono === b.telefono && (apellidoA === apellidoB || !apellidoA || !apellidoB)
  : apellidoA === apellidoB)
```

La relación no es transitiva: no agrupar por clave. Indexar por nombre normalizado y, para cada fila, juntar las que son la misma persona; es error si hay más de una y alguna del grupo no trae RUT. Usar la misma comparación para "ya existe" y para `MENSAJE_YA_PENDIENTE`. `rutas.ts` entrega a `validarImportacion` los socios no eliminados como `Persona`.

- [ ] **Step 4: Textos del panel**

- Párrafo de "1. Completa la plantilla": `Usa las columnas de la plantilla, sin cambiarlas. Solo el nombre es obligatorio; si pones el plan, pon también su fecha de vencimiento. El RUT es opcional: los socios sin RUT quedan con “RUT pendiente” y lo completas después en Socios. Si dejas vacío “Acepta WhatsApp” o “Acepta correo”, cuenta como “No”. No se registran pagos.`
- `notaDeValidas` suma, cuando son más de cero: `N quedará(n) sin plan.`, `N quedará(n) sin teléfono.`, `N quedará(n) sin apellido.` (con `cantidad`).
- `datosDeFila` no deja doble espacio sin apellido.

- [ ] **Step 5: Verificar**

Run: `pnpm --filter @corexa/shared build && pnpm typecheck && pnpm lint && pnpm test && pnpm --filter @corexa/api test:integracion`
Expected: PASS.

- [ ] **Step 6: Commit**

`git commit -m "feat: la importación de socios solo exige el nombre"`

---

### Task 3: "Asignar plan" muestra el vencimiento antes de guardar

**Files:**
- Modify: `packages/shared/src/pagos.ts`, `packages/shared/src/pagos.test.ts`
- Modify: `apps/admin/src/components/socios/asignar-plan.tsx`
- Create: `apps/admin/e2e/importacion-flexible.spec.ts`

**Interfaces:**
- Produces: `previsionDeAsignacion(p: { inicio: FechaISO; hoy: FechaISO; plan: DuracionPlan }): { vencimiento: FechaISO; periodos: number }` — mismo vencimiento y día de pago que usa `asignar-plan.ts` en la API; `periodos` sale de `periodosAdeudados`.

- [ ] **Step 1: Pruebas que fallan** (con `hoy` = `2026-12-06`)

```ts
const mensual = { duracionDias: 30, duracionMeses: 1 };
expect(previsionDeAsignacion({ inicio: '2026-12-01', hoy, plan: mensual }))
  .toEqual({ vencimiento: '2027-01-01', periodos: 0 });
expect(previsionDeAsignacion({ inicio: '2026-08-15', hoy, plan: mensual }))
  .toEqual({ vencimiento: '2026-09-15', periodos: 3 });
expect(previsionDeAsignacion({ inicio: '2026-11-06', hoy, plan: mensual }))   // vence hoy: no debe
  .toEqual({ vencimiento: '2026-12-06', periodos: 0 });
expect(previsionDeAsignacion({ inicio: '2026-01-01', hoy, plan: { duracionDias: 30 } }))
  .toEqual({ vencimiento: '2026-01-31', periodos: 1 });
```

Run: `pnpm --filter @corexa/shared test pagos` → FAIL.

- [ ] **Step 2: Implementar la función y compilar shared.** Run el mismo comando → PASS.

- [ ] **Step 3: E2E que falla** (`importacion-flexible.spec.ts`, como `rut-pendiente.spec.ts`: corre en escritorio y celular con datos aleatorios)

Pasos: importar un Excel con dos filas de solo nombre (nombres con sufijo aleatorio) → la vista previa muestra `2 quedarán sin plan.`, `2 quedarán sin teléfono.`, `2 quedarán sin apellido.` → abrir una ficha desde Socios, se ve "Sin teléfono" → "Asignar plan", elegir "Mensual", poner en "Inicio del periodo pagado" una fecha de hace 100 días → se ve `Quedará vencido` → ponerla en hoy → se ve `Vence el <fecha>` y desaparece el aviso → "Guardar plan" → la ficha muestra el plan.

Run: `pnpm test:e2e importacion-flexible` → FAIL en "Inicio del periodo pagado".

- [ ] **Step 4: Implementar el diálogo**

La etiqueta del campo pasa a `Inicio del periodo pagado`. Con plan elegido e inicio válido, debajo: `Vence el dd-mm-aaaa.`; si `periodos > 0`, además un aviso `Quedará vencido y deberá <formatearPesos(periodos × precio)>.`, agregando ` (N meses)` si `N > 1`. Sin plan o con fecha incompleta no se muestra nada.

- [ ] **Step 5: Verificar** — Run: `pnpm typecheck && pnpm lint && pnpm test:e2e importacion-flexible` → PASS en `escritorio` y `celular`.

- [ ] **Step 6: Commit**

`git commit -m "feat: Asignar plan muestra el vencimiento y la deuda antes de guardar"`

---

### Task 4: Verificación completa y estado

**Files:**
- Modify: `CLAUDE.md` (solo "Estado del proyecto")

- [ ] **Step 1: Todo en verde**

Run: `pnpm format:check && pnpm typecheck && pnpm lint && pnpm test && pnpm build`, luego `pnpm test:integracion`, luego `pnpm test:e2e` (de a una).
Expected: PASS.

- [ ] **Step 2: Probar con el archivo real, solo conteos**

Con un test temporal en `apps/api/tests/unit/`, pasar `Gimnasio_cosmos/Socios Cosmos para completar.xlsx` por `leerExcel` + `validarImportacion` (contexto vacío) e imprimir **solo** la cantidad de filas y los errores agrupados por columna y mensaje con los dígitos reemplazados. Borrar el test.
Expected: 327 filas; los únicos errores son 4 filas de socio repetido. `git status` limpio.

- [ ] **Step 3: Actualizar "Estado del proyecto" y commit**

`git commit -m "docs: estado tras la importación flexible"`

- [ ] **Step 4: Pedir OK para publicar.** Al publicar, avisar: recargar el panel antes de importar; no volver atrás la API una vez importados socios sin teléfono; en el archivo de Cosmos dejar una sola fila de cada una de las 2 personas repetidas.
