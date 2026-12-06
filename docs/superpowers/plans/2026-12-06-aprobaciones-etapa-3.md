# Aprobaciones del administrador — Etapa 3 (planes, precio especial, congelar y reactivar)

> **Para quien ejecute:** usar superpowers:executing-plans (en esta sesión, ejecución nativa) con un revisor final fresco. Los pasos usan casillas (`- [ ]`).

**Meta:** el entrenador puede _pedir_ crear o editar un plan, poner, cambiar o quitar un precio especial, congelar y reactivar una membresía; un administrador o staff lo aprueba desde la bandeja y el servidor ejecuta la acción real con las reglas de hoy.

**Arquitectura:** se reutiliza la cola de la etapa 1 (`solicitudes_aprobacion`) con cinco tipos nuevos y una columna `datos jsonb` (inmutable) para lo pedido. La lógica de las rutas de planes, precio especial y congelamiento se extrae a funciones `(tx, …)` que usan **las mismas** la ruta directa, el ensayo al pedir (un `SAVEPOINT` que se deshace) y el ejecutor al aprobar (el `SAVEPOINT aprobar_solicitud` de hoy). Al aprobar se comprueba que el plan o la membresía sigan siendo los que vio el entrenador; si no, la solicitud queda `no_aplicable`. El panel cambia los botones de Planes y de la ficha por "Pedir …" para quien tiene `solicitudes.crear` y la bandeja muestra el antes → después con datos del momento.

**Tecnología:** la existente (Fastify + Zod + Prisma 7 + PostgreSQL con RLS; Next.js). **Sin dependencias nuevas.**

**Diseño aprobado:** `docs/superpowers/specs/2026-12-05-aprobaciones-y-avisos.md` (sección "Tipos y etapas", punto 3). Etapas 1 y 2: `docs/superpowers/plans/2026-12-05-aprobaciones-etapa-1.md` y `2026-12-05-avisos-etapa-2.md`.

## Restricciones globales

- Reglas de `CLAUDE.md` (multi-tenant con RLS; el `gimnasio_id` sale del token; Zod en toda entrada; auditar; sin secretos en logs; español de Chile; sin ternarios anidados).
- Del diseño, textual: "El entrenador **no gana ningún permiso directo**. Sin cola, sigue recibiendo 403." — `POST /v1/planes`, `PUT /v1/planes/:id`, `PUT`/`DELETE /v1/socios/:id/precio-especial`, `POST /v1/socios/:id/congelar` y `/reactivar` siguen con `planes.gestionar`.
- "Admin y staff siguen haciendo todo directamente, sin pasar por la cola."
- "Que una solicitud ejecute algo que hoy el sistema rechazaría (se revalida al aprobar)" es un fracaso: el ejecutor llama a las funciones extraídas, nunca a una copia.
- "Que dos aprobadores ejecuten la misma solicitud" es un fracaso: se mantiene el `SELECT … FOR UPDATE` de `resolverSolicitud`.
- "**Una sola pendiente** por tipo y entidad (la segunda recibe 409 'ya hay una pendiente')": mensaje existente `Ya hay una solicitud pendiente para esto.`
- Vencimiento: "El resto vence a las **24 horas**" → `24 * 60` minutos para los cinco tipos nuevos.
- Quién aprueba: "Quien tenga hoy el permiso de la acción: **administrador y staff**" → `PERMISO_DE_SOLICITUD` = `'planes.gestionar'` para los cinco.
- Aviso: "**Texto fijo y genérico:** 'COREXA Gym — Hay una solicitud por aprobar'. Sin nombre, monto ni RUT." No cambia (`AVISO_SOLICITUD`).
- Correo: "solo a quien **no tiene ningún aparato activado** y solo para solicitudes que no son de ingreso. Texto genérico."
- Auditoría: "Las acciones que se ejecutan al aprobar conservan su registro de hoy más `solicitadoPor`" → campo `solicitadoPorId` en `plan.crear`, `plan.editar`, `membresia.precio_especial`, `membresia.congelar`, `membresia.reactivar`, agregado solo si viene (patrón de `anularPago`).
- Migración nueva **después** de `20261212000000_suscripciones_push`: `20261213000000_solicitudes_planes_y_membresias`. Sin `DELETE`, sin `UPDATE` sobre `datos`.
- Convenciones: PowerShell con `cd C:\Python\corexa; fnm env --use-on-cd | Out-String | Invoke-Expression`; antes de typecheck `pnpm --filter @corexa/shared build` y `pnpm --filter @corexa/api exec prisma generate`; integración con Docker, `$env:PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION='si'; cd apps/api; pnpm exec vitest run --config vitest.integracion.config.ts <archivo>`; **nunca dos suites de base ni E2E a la vez**; `pnpm format`; lint `--max-warnings 0`; no tocar `render.yaml`; rama `aprobaciones-etapa-3`; commits en español terminados en `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; el panel tiene `apps/admin/AGENTS.md` (aquí solo se editan componentes cliente existentes).

## Enfoque de revisión (casos que el diseño implica y que más pueden morder; cada uno tiene su prueba en la tarea indicada)

1. **El administrador edita el plan mientras la petición espera:** aprobar no debe pisar su edición más nueva con la versión vieja del entrenador → `no_aplicable` "El plan cambió desde que se pidió. Pide el cambio de nuevo." y el plan conserva lo del administrador. (Tarea 6)
2. **La membresía del socio cambió entre pedir y aprobar** (se terminó y se asignó otro plan): un precio especial o un congelamiento pedido para la anterior no se aplica a la nueva → `no_aplicable` "El plan del socio cambió desde que se pidió." (Tareas 4 y 6)
3. **Nombre de plan repetido al aprobar por una carrera con la ruta directa** (el administrador crea "Mensual" mientras otro aprueba la petición de "Mensual"): nunca 500 ni transacción abortada; queda exactamente un plan y la solicitud termina `aprobada` o `no_aplicable`, jamás `pendiente`. (Tarea 6)
4. **Una regla que al aprobar responde 400** (fecha "desde" que ya no calza, datos guardados que ya no pasan el esquema): la solicitud se cierra `no_aplicable` con el mensaje del campo, en vez de dejar al aprobador con "Revisa los datos ingresados" para siempre. (Tarea 6)
5. **Doble clic o variantes del mismo plan nuevo** ("Mensual" y " mensual "): la segunda petición recibe 409 y hay una sola pendiente. (Tarea 5)

## Decisiones tomadas al planificar (revisables)

1. **Cinco tipos nuevos:** `crear_plan`, `editar_plan`, `precio_especial` (poner, cambiar y, con `monto: null`, quitar: un solo tipo para que no convivan "poner" y "quitar" pendientes del mismo socio), `congelar`, `reactivar`. Caben en `tipo VARCHAR(20)`.
2. **Una columna `datos jsonb`** (nula en los tipos de la etapa 1, obligatoria en los nuevos) con lo pedido y la "huella" de lo que vio el entrenador. **Sin texto libre dentro:** el motivo de la solicitud **es** el motivo de la acción en precio especial y congelar (se valida con el mismo esquema de la ruta, 1–120, así cabe en `motivo_precio_especial`/`motivo_congelamiento` sin truncar). Por eso la eliminación de datos de un socio (Ley 21.719) no cambia: ya redacta `motivo` y cierra las pendientes.
3. **Motivo** en `crear_plan`, `editar_plan` y `reactivar` (la ruta directa no lo pide): `esquemaAutorizacionIngreso.shape.motivo` (3–300). En `precio_especial` (también al quitar) y `congelar`: el `motivo` de `esquemaPrecioEspecial`/`esquemaCongelar` (1–120).
4. **Entidad de cada tipo** (para "una pendiente por tipo y entidad"): `editar_plan` → id del plan; `precio_especial`, `congelar`, `reactivar` → id del socio (como la ruta, que trabaja por socio); `crear_plan` → un UUID derivado del nombre normalizado (md5 de `crear_plan:` + nombre en minúsculas, sin espacios repetidos ni en los bordes). Sin columnas nuevas ni cambios al índice único.
5. **Validar al pedir = ensayar la acción** dentro de un `SAVEPOINT` que siempre se deshace (solo los tipos nuevos). El entrenador recibe al tiro el mismo 400/404/409 que recibiría el administrador ("Ya existe un plan con ese nombre.", "Solo se puede congelar a un socio al día o por vencer."), sin reescribir reglas. Requisito: las funciones extraídas no tienen efectos fuera de la transacción (hoy ninguna envía correos).
6. **Huellas al aprobar:** `editar_plan` guarda `versionPlan` (`planes.actualizado_en` al pedir) y los tipos de membresía guardan `membresiaId`. Si no coinciden al aprobar → 409 → `no_aplicable`. Se compara en JavaScript (`getTime()` de dos lecturas), no en SQL, para no chocar con los microsegundos de `now()`.
7. **Un 400 al aprobar también cierra la solicitud** (`no_aplicable`), además del 404 y el 409 de hoy; el `resultado` es el mensaje del primer campo si lo hay. Vale también para los tipos de la etapa 1 (hoy un 400 la dejaría trabada en pendiente).
8. **Reactivar cuenta los días congelados hasta el día en que se aprueba** (la misma regla "contados hasta hoy" de la ruta directa); el resumen lo calcula con la fecha de la consulta.
9. **Correo de respaldo para todos los tipos salvo `autorizar_ingreso`** (hoy solo `anular_pago`): es lo que dice el diseño y estos tipos pueden esperar. Texto genérico igual.
10. **Sin `solicitud.vencer`** (se mantiene la decisión 1 de la etapa 1: el vencimiento se calcula al leer).
11. **Datos del momento solo mientras está pendiente:** en las resueltas la bandeja muestra lo pedido (de `datos`), no el estado de hoy, que confundiría.
12. **Quitar un precio especial que no existe** se rechaza al pedir (409 "Este socio no tiene precio especial."); la ruta directa lo sigue aceptando como hoy.
13. **El entrenador no puede pedir activar ni desactivar un plan** (decisión del dueño, 2026-12-06: "solo crearla, cambiar de precio o duración"). `crear_plan` solo admite `activo: true`; en `editar_plan` el `activo` pedido debe ser igual al del plan de hoy; si no, 400 "Activar o desactivar un plan lo hace un administrador." (en `plan.activo`). El formulario en modo pedir no muestra ese campo y envía el valor de hoy. El ejecutor vuelve a exigirlo (si el administrador cambió `activo` entre pedir y aprobar, la huella `versionPlan` ya lo cierra como `no_aplicable`). El resumen nunca dice "Pasa a inactivo/activo" en solicitudes pedidas, y `crear_plan` nunca dice "inactivo".
14. **Reactivar cuenta los días hasta que se aprueba:** confirmado por el dueño (2026-12-06), igual que la decisión 8.

---

## Tarea 1 — Tipos, esquemas y detalle compartidos

**Archivos:**
- Modificar: `packages/shared/src/esquemas/solicitudes.ts`, `packages/shared/src/esquemas/solicitudes.test.ts`, `apps/api/src/modules/solicitudes/servicio.ts` (guarda transitoria, paso 4)

**Interfaces — consume:** `esquemaPlanEntrada`, `esquemaPrecioEspecial`, `esquemaCongelar` (`esquemas/gestion.ts`), `esquemaAutorizacionIngreso` (`esquemas/asistencia.ts`).
**Produce:**
- `TIPOS_SOLICITUD = ['anular_pago', 'autorizar_ingreso', 'crear_plan', 'editar_plan', 'precio_especial', 'congelar', 'reactivar'] as const`
- `TIPOS_SOLICITUD_ETAPA_3 = ['crear_plan', 'editar_plan', 'precio_especial', 'congelar', 'reactivar'] as const satisfies readonly TipoSolicitud[]`
- `VENCIMIENTO_SOLICITUD_MINUTOS`: los cinco nuevos en `24 * 60`. `PERMISO_DE_SOLICITUD`: los cinco en `'planes.gestionar'`.
- `esquemaCrearSolicitud` suma cinco `z.strictObject` a la unión por `tipo`:
  - `{ tipo: 'crear_plan', plan: esquemaPlanEntrada, motivo: motivoSolicitud }`
  - `{ tipo: 'editar_plan', planId: id, plan: esquemaPlanEntrada, motivo: motivoSolicitud }`
  - `{ tipo: 'precio_especial', socioId: id, monto: esquemaPrecioEspecial.shape.monto.nullable(), motivo: esquemaPrecioEspecial.shape.motivo }`
  - `{ tipo: 'congelar', socioId: id, desde: esquemaCongelar.shape.desde, motivo: esquemaCongelar.shape.motivo }`
  - `{ tipo: 'reactivar', socioId: id, motivo: motivoSolicitud }`
  - con `const motivoSolicitud = esquemaAutorizacionIngreso.shape.motivo` (reutilizado, no copiado).
- `esquemaDetalleSolicitud` y `type DetalleSolicitud`:

```ts
const vistaPlan = z.object({
  nombre: z.string(), precio: z.number(), duracionDias: z.number(),
  duracionMeses: z.number().nullable(), visitasSemana: z.number().nullable(), activo: z.boolean(),
});
export const esquemaDetalleSolicitud = z.discriminatedUnion('clase', [
  // actual: el plan de hoy (solo editar y solo pendiente); propuesto: lo que quedaría guardado.
  z.object({ clase: z.literal('plan'), actual: vistaPlan.nullable(), propuesto: vistaPlan }),
  // plan y actual (precio especial de hoy, null = no tiene) solo mientras está pendiente.
  z.object({ clase: z.literal('precio'), nuevo: z.number().nullable(),
    plan: z.object({ nombre: z.string(), precio: z.number() }).nullable(), actual: z.number().nullable() }),
  z.object({ clase: z.literal('congelar'), desde: z.string(), vencimiento: z.string().nullable() }),
  z.object({ clase: z.literal('reactivar'), congeladaDesde: z.string().nullable(), dias: z.number().nullable(),
    vencimientoAntes: z.string().nullable(), vencimientoDespues: z.string().nullable() }),
]);
```
- `type VistaPlan = z.infer<typeof vistaPlan>` (exportado; lo usa el panel).
- `esquemaSolicitud` suma `detalle: esquemaDetalleSolicitud.nullable().optional()` (opcional: un panel nuevo frente a una API anterior no se rompe).

- [ ] **Paso 1: tests que fallan** en `solicitudes.test.ts`:

```ts
it('acepta las cinco formas nuevas', () => { /* una de cada una */ expect(r.success).toBe(true) });
it('crear_plan rechaza un plan inválido con el mismo mensaje que la ruta', () => {
  // plan.precio = 0
  expect(error.issues[0]).toMatchObject({ path: ['plan', 'precio'], message: 'El precio debe ser mayor que cero.' });
});
it('precio_especial acepta monto null para quitar y rechaza un motivo de 121 caracteres', ...);
it('congelar rechaza una fecha inválida y un campo de más (gimnasioId)', ...);
it('reactivar, crear_plan y editar_plan exigen un motivo de 3 a 300', ...);
it('los tipos de la etapa 3 vencen a las 24 h y piden planes.gestionar', () => {
  for (const t of TIPOS_SOLICITUD_ETAPA_3) {
    expect(VENCIMIENTO_SOLICITUD_MINUTOS[t]).toBe(1440);
    expect(PERMISO_DE_SOLICITUD[t]).toBe('planes.gestionar');
  }
});
it('esquemaSolicitud acepta detalle null y sin detalle', ...);
```
- [ ] **Paso 2:** `pnpm --filter @corexa/shared test` → fallan por lo que falta.
- [ ] **Paso 3:** implementa lo de "Produce".
- [ ] **Paso 4:** para que la API siga compilando, al comienzo de `validarObjetivo` (`apps/api/src/modules/solicitudes/servicio.ts`) los tipos que no son de la etapa 1 responden `conflicto('Este tipo de solicitud aún no está disponible.')` (lo reemplaza la tarea 5). `pnpm --filter @corexa/shared test`, `pnpm --filter @corexa/shared build` y `pnpm --filter @corexa/api typecheck` → pasan.
- [ ] **Paso 5:** commit "Define los tipos de solicitud de planes, precio especial y congelamiento".

## Tarea 2 — Migración: tipos nuevos y columna `datos`

**Archivos:**
- Crear: `apps/api/prisma/migrations/20261213000000_solicitudes_planes_y_membresias/migration.sql`
- Modificar: `apps/api/prisma/schema.prisma` (`datos Json? @db.JsonB` en `SolicitudAprobacion`)
- Test: `apps/api/tests/integracion/seguridad/solicitudes-rls.test.ts`

**Produce:** columna `solicitudes_aprobacion.datos` (jsonb, nula).

```sql
ALTER TABLE "solicitudes_aprobacion" DROP CONSTRAINT "solicitudes_aprobacion_tipo_check";
ALTER TABLE "solicitudes_aprobacion" ADD CONSTRAINT "solicitudes_aprobacion_tipo_check"
  CHECK ("tipo" IN ('anular_pago', 'autorizar_ingreso', 'crear_plan', 'editar_plan',
                    'precio_especial', 'congelar', 'reactivar'));
-- Lo pedido, sin texto libre (el motivo va en "motivo"). Inmutable: no hay GRANT UPDATE.
ALTER TABLE "solicitudes_aprobacion" ADD COLUMN "datos" JSONB;
ALTER TABLE "solicitudes_aprobacion" ADD CONSTRAINT "solicitudes_aprobacion_datos_check"
  CHECK (("datos" IS NULL OR jsonb_typeof("datos") = 'object')
     AND ("tipo" IN ('anular_pago', 'autorizar_ingreso') OR "datos" IS NOT NULL));
```
(El `GRANT SELECT, INSERT` de tabla ya cubre la columna nueva; el `GRANT UPDATE` por columnas **no** se toca. Las filas de producción son de la etapa 1, con `datos` nulo: los CHECK pasan.)

- [ ] **Paso 1: tests que fallan** (patrón del archivo):

```ts
it('acepta un tipo nuevo con datos y rechaza un tipo desconocido', ...); // 'borrar_todo' → /solicitudes_aprobacion_tipo_check/
it('un tipo nuevo sin datos, o con datos que no son un objeto, choca con el CHECK', ...); // /solicitudes_aprobacion_datos_check/
it('la aplicación no puede actualizar datos', ...); // UPDATE … SET datos = '{}' → /permission denied/
```
- [ ] **Paso 2:** corre el archivo; fallan.
- [ ] **Paso 3:** migración, modelo y `pnpm --filter @corexa/api exec prisma generate`.
- [ ] **Paso 4:** el archivo en verde, `invariantes.test.ts` en verde sin cambios (no hay tabla nueva) y `pnpm db:drift` sin diferencias.
- [ ] **Paso 5:** commit "Permite guardar lo pedido en las solicitudes de planes y membresías".

## Tarea 3 — Extraer la lógica de planes (sin cambiar la ruta)

**Archivos:**
- Crear: `apps/api/src/modules/planes/servicio.ts`
- Modificar: `apps/api/src/modules/planes/rutas.ts` (queda solo HTTP: permisos, esquemas, `enContexto`, 201/200)
- Test: `apps/api/tests/integracion/gestion/planes-servicio.test.ts`

**Produce** (se mueven `planConUso`, `aGuardar`, `fijarDiaDePago`, `planExistente` y los dos mensajes):
- `MENSAJE_NOMBRE_REPETIDO = 'Ya existe un plan con ese nombre.'`, `MENSAJE_PLAN_CAMBIO = 'El plan cambió desde que se pidió. Pide el cambio de nuevo.'`
- `planAGuardar(entrada: DatosPlan, mesesActuales: number | null): DatosPlan & { duracionMeses: number | null; duracionDias: number }` (ex `aGuardar`).
- `leerPlan(tx: ClienteTx, id: string): Promise<Plan | null>` (ex `planConUso`).
- `crearPlan(tx: ClienteTx, p: { gimnasioId: string; usuarioId: string; datos: DatosPlan; solicitadoPorId?: string }): Promise<Plan>`
- `editarPlan(tx: ClienteTx, p: { id: string; gimnasioId: string; usuarioId: string; datos: DatosPlan; versionEsperada?: Date; solicitadoPorId?: string }): Promise<Plan>`

Reglas nuevas, invisibles para la ruta:
- Nombre repetido: antes de insertar o renombrar, `findFirst` por el nombre exacto en otro plan (mismo criterio que el índice único) → `conflicto(MENSAJE_NOMBRE_REPETIDO)` **sin error de base**; y la violación de unicidad (carrera) también se convierte dentro de la función. Así el ejecutor nunca recibe un error de Prisma.
- `versionEsperada` presente y distinta (`actual.actualizadoEn.getTime() !== versionEsperada.getTime()`) → `conflicto(MENSAJE_PLAN_CAMBIO)`, antes de cualquier escritura.
- `solicitadoPorId` se agrega a los `datos` de `plan.crear` y `plan.editar` solo si viene.

- [ ] **Paso 1 (línea base):** corre de a una `gestion/gestion.test.ts`, `gestion/planes-por-mes.test.ts`, `seguridad/rutas.test.ts` y `seguridad/aislamiento.test.ts`; anota que pasan.
- [ ] **Paso 2: tests que fallan** en `planes-servicio.test.ts` (llamando al servicio con `enContexto` como `solicitudes-servicio.test.ts`):

```ts
it('crearPlan con solicitadoPorId lo deja en la auditoría plan.crear', ...); // datos.solicitadoPorId === entrenador.id
it('crearPlan con un nombre repetido lanza 409 sin abortar la transacción', ...);
  // dentro del mismo tx, después del 409 atrapado, un SELECT 1 sigue funcionando
it('editarPlan con una versión vieja lanza 409 "El plan cambió…" y no cambia nada', ...);
it('editarPlan sin versionEsperada se comporta como la ruta', ...);
```
- [ ] **Paso 3:** corre; fallan (no existe el módulo).
- [ ] **Paso 4:** implementa `servicio.ts` y haz que la ruta lo llame (la ruta deja de atrapar la unicidad: ya viene como 409).
- [ ] **Paso 5:** el archivo nuevo y las cuatro suites de la línea base en verde, **sin tocar sus tests**.
- [ ] **Paso 6:** commit "Extrae la creación y edición de planes para reutilizarlas".

## Tarea 4 — Extraer precio especial, congelar y reactivar (sin cambiar las rutas)

**Archivos:**
- Crear: `apps/api/src/modules/socios/acciones-membresia.ts`, `apps/api/src/modules/socios/acciones-membresia.test.ts` (unitario)
- Modificar: `apps/api/src/modules/socios/precio-especial.ts`, `apps/api/src/modules/socios/congelar.ts` (las rutas llaman a las funciones y después `detalleExistente`)
- Test: `apps/api/tests/integracion/gestion/acciones-membresia.test.ts`

**Produce:**
- `MENSAJE_MEMBRESIA_CAMBIO = 'El plan del socio cambió desde que se pidió.'`
- `membresiaBloqueada(tx: ClienteTx, socioId: string): Promise<Membresia>` (movida tal cual).
- `calcularReactivacion(m: { vencimiento: FechaISO; congeladaDesde: FechaISO | null }, hoy: FechaISO): { dias: number; vencimientoAntes: FechaISO; vencimientoDespues: FechaISO }` — pura; la misma cuenta que hoy (`max(0, hoy − desde)`; sin fecha, 0).
- `cambiarPrecioEspecial(tx, p: { socioId: string; gimnasioId: string; usuarioId: string; nuevo: DatosPrecioEspecial | null; membresiaEsperadaId?: string; solicitadoPorId?: string }): Promise<void>`
- `congelarMembresia(tx, p: { socioId: string; gimnasioId: string; usuarioId: string; desde: FechaISO; motivo: string; hoy: FechaISO; membresiaEsperadaId?: string; solicitadoPorId?: string }): Promise<void>`
- `reactivarMembresia(tx, p: { socioId: string; gimnasioId: string; usuarioId: string; hoy: FechaISO; membresiaEsperadaId?: string; solicitadoPorId?: string }): Promise<void>` (usa `calcularReactivacion`; `diaPago` solo si `dias > 0`, como hoy).
- En las tres: `membresiaEsperadaId` presente y distinto del id de la membresía vigente → `conflicto(MENSAJE_MEMBRESIA_CAMBIO)` antes de escribir. Las rutas pasan `hoy: hoyEnChile()` y no pasan los opcionales. `cambiarPrecioEspecial` conserva su lectura sin bloqueo (como hoy).

- [ ] **Paso 1 (línea base):** corre de a una `gestion/precio-especial.test.ts`, `gestion/congelar.test.ts` y `gestion/cuotas-atrasadas.test.ts`; anota que pasan.
- [ ] **Paso 2: tests que fallan.** Unitario:

```ts
it('cuenta los días congelados hasta hoy y corre el vencimiento', () =>
  expect(calcularReactivacion({ vencimiento: '2026-12-20', congeladaDesde: '2026-12-01' }, '2026-12-11'))
    .toEqual({ dias: 10, vencimientoAntes: '2026-12-20', vencimientoDespues: '2026-12-30' }));
it('sin fecha de congelamiento no suma días', ...);       // dias 0, mismo vencimiento
it('una fecha de congelamiento futura no resta días', ...); // desde > hoy → dias 0
```
Integración (`acciones-membresia.test.ts`):
```ts
it('con otra membresía esperada, las tres acciones lanzan 409 "El plan del socio cambió…" y no cambian nada', ...);
it('solicitadoPorId llega a membresia.precio_especial, membresia.congelar y membresia.reactivar', ...);
```
- [ ] **Paso 3:** corre; fallan.
- [ ] **Paso 4:** implementa y cablea las rutas.
- [ ] **Paso 5:** unitarios (`pnpm --filter @corexa/api test`), el archivo nuevo y las tres suites de la línea base en verde **sin tocar sus tests**.
- [ ] **Paso 6:** commit "Extrae precio especial, congelar y reactivar para reutilizarlos".

## Tarea 5 — Pedir: objetivo, ensayo y aviso

**Archivos:**
- Crear: `apps/api/src/modules/solicitudes/acciones.ts`
- Modificar: `apps/api/src/modules/solicitudes/servicio.ts` (`crearSolicitud` usa `objetivoDe` y `ensayarAccion`; `validarObjetivo` y `ejecutar` se mudan a `acciones.ts`), `apps/api/src/modules/avisos/notificar.ts` (`tieneCorreoDeRespaldo`)
- Tests: `apps/api/tests/integracion/gestion/solicitudes-planes-pedir.test.ts`; ampliar `apps/api/tests/integracion/gestion/avisos-notificar.test.ts`

**Interfaces — consume:** tareas 1, 3 y 4; `socioDisponible` (se muda con `validarObjetivo`).
**Produce (`acciones.ts`):**
- `idDeNombreDePlan(nombre: string): string` — `node:crypto` md5 de `` `crear_plan:${nombre.trim().replace(/\s+/g, ' ').toLocaleLowerCase('es-CL')}` `` con formato UUID `8-4-4-4-12`.
- `interface AccionPedida { tipo: TipoSolicitud; entidadId: string; socioId: string | null; datos: unknown; motivo: string; solicitanteId: string }`
- `objetivoDe(tx: ClienteTx, datos: CrearSolicitud, gimnasioId: string): Promise<{ entidadId: string; socioId: string | null; datos: Prisma.InputJsonObject | null }>` — etapa 1 igual que hoy (`datos: null`); nuevos:
  - `crear_plan` → `{ entidadId: idDeNombreDePlan(plan.nombre), socioId: null, datos: { plan } }`
  - `editar_plan` → plan inexistente 404 "No encontramos ese plan."; `{ entidadId: planId, socioId: null, datos: { plan, versionPlan: actual.actualizadoEn.toISOString() } }`
  - En `crear_plan` y `editar_plan`, además (la comprobación vive en `ejecutarAccion`, para que la corran igual el ensayo al pedir y la aprobación): `plan.activo` debe ser `true` (crear) o igual al `activo` del plan de hoy (editar); si no, 400 `{ campo: 'plan.activo' }` "Activar o desactivar un plan lo hace un administrador." (decisión 13).
  - `precio_especial` / `congelar` / `reactivar` → `socioDisponible` (404 "No encontramos ese socio."), membresía no terminada (409 "Este socio no tiene un plan vigente."); `entidadId = socioId`; `datos` = `{ monto, membresiaId }` / `{ desde, membresiaId }` / `{ membresiaId }`. Quitar (`monto: null`) sin precio especial vigente → 409 "Este socio no tiene precio especial."
- `ejecutarAccion(tx: ClienteTx, accion: AccionPedida, p: { gimnasioId: string; usuarioId: string; ahora: Date }): Promise<void>` — vuelve a validar `accion.datos` con un esquema Zod interno por tipo (`DATOS_GUARDADOS`); si no pasa → `conflicto('Los datos de esta solicitud ya no son válidos. Pide de nuevo.')`. Luego: `crearPlan` / `editarPlan({ versionEsperada: new Date(versionPlan) })` / `cambiarPrecioEspecial({ nuevo: monto === null ? null : { monto, motivo } })` / `congelarMembresia({ desde, motivo, hoy: hoyEnChile(p.ahora) })` / `reactivarMembresia({ hoy: hoyEnChile(p.ahora) })`, siempre con `membresiaEsperadaId`, `solicitadoPorId: accion.solicitanteId` y `usuarioId: p.usuarioId`; `anular_pago` y `autorizar_ingreso` como hoy.
- `ensayarAccion(tx, accion: AccionPedida, p): Promise<void>` — el orden importa (un error de base deja la transacción abortada hasta el `ROLLBACK TO`):

```ts
await tx.$executeRaw`SAVEPOINT ensayo_solicitud`;
try {
  await ejecutarAccion(tx, accion, p);
} finally {
  await tx.$executeRaw`ROLLBACK TO SAVEPOINT ensayo_solicitud`;
  await tx.$executeRaw`RELEASE SAVEPOINT ensayo_solicitud`;
}
```
- `crearSolicitud`: para los `TIPOS_SOLICITUD_ETAPA_3`, `ensayarAccion` con el entrenador como `usuarioId`, **antes** de cerrar vencidas e insertar; guarda `datos`. Los errores del ensayo (400 con campos, 404, 409) se responden tal cual.
- `notificar.ts`: `tieneCorreoDeRespaldo(tipo) = tipo !== 'autorizar_ingreso'`.

- [ ] **Paso 1: tests que fallan** (`solicitudes-planes-pedir.test.ts`, escenario como el de `solicitudes-resolver.test.ts`, con un socio al día y otro vencido):

```ts
it('el entrenador pide crear un plan: 201 pendiente, vence en 24 h y el plan no existe', ...);
it('pedir un plan con un nombre que ya existe: 409 "Ya existe un plan con ese nombre." y ninguna solicitud', ...);
it('"Mensual Plus" y " mensual   plus " son la misma petición: la segunda recibe 409', ...); // Enfoque 5
it('pedir editar un plan de otro gimnasio: 404 y ninguna fila', ...);
it('pedir congelar a un socio vencido: 409 "Solo se puede congelar a un socio al día o por vencer."', ...);
it('pedir congelar desde antes del inicio: 400 con el campo desde', ...);
it('pedir reactivar una membresía que no está congelada: 409 "Esta membresía no está congelada."', ...);
it('pedir quitar un precio especial que no existe: 409 "Este socio no tiene precio especial."', ...);
it('pedir crear un plan con activo:false, o editar uno cambiando su activo: 400 "Activar o desactivar un plan lo hace un administrador." y ninguna solicitud', ...); // decisión 13
it('pedir editar un plan inactivo dejándolo inactivo (precio nuevo) sí se acepta', ...);
it('el ensayo no deja rastro: plan, membresía y auditoría quedan igual salvo solicitud.crear', ...);
it('precio_especial y congelar del mismo socio pueden esperar a la vez; dos precio_especial no', ...);
it('datos guarda la huella: versionPlan en editar_plan y membresiaId en las de membresía; sin el motivo', ...);
it('el entrenador sigue con 403 en POST/PUT /v1/planes, PUT/DELETE precio-especial, congelar y reactivar', ...);
```
En `avisos-notificar.test.ts`:
```ts
it('al pedir crear un plan sale push a admin y staff y correo a quien no tiene aparato', ...);
```
- [ ] **Paso 2:** corre los dos archivos; fallan.
- [ ] **Paso 3:** implementa.
- [ ] **Paso 4:** los dos archivos en verde, y de a una `solicitudes-servicio.test.ts`, `solicitudes-resolver.test.ts` y `solicitudes-eliminar-datos.test.ts` siguen en verde; `pnpm --filter @corexa/api typecheck`.
- [ ] **Paso 5:** commit "El entrenador puede pedir cambios de planes, precio especial y congelamiento".

## Tarea 6 — Aprobar: ejecutor y cierre como no aplicable

**Archivos:**
- Modificar: `apps/api/src/modules/solicitudes/servicio.ts` (`resolverSolicitud` llama a `ejecutarAccion` con la fila; `esMotivoParaCerrar` y `mensajeDeCierre`)
- Test: `apps/api/tests/integracion/gestion/solicitudes-planes-resolver.test.ts`

**Produce:**
- `esMotivoParaCerrar(error: unknown): error is ErrorApp` — `estadoHttp` 400, 404 o 409.
- `mensajeDeCierre(error: ErrorApp): string` — `error.detalles?.[0]?.mensaje ?? error.message`, cortado a 300. Se usa en `resultado` y en la auditoría `solicitud.no_aplicable`.

- [ ] **Paso 1: tests que fallan** (las aprobaciones por HTTP salvo donde se indica):

```ts
it('aprobar crear_plan crea el plan pedido; plan.crear tiene como autor al aprobador y solicitadoPorId al entrenador', ...);
it('aprobar editar_plan aplica el cambio; de días a meses fija el día de pago como la ruta', ...);
it('el admin edita el plan mientras espera: aprobar deja no_aplicable "El plan cambió…" y el plan conserva lo del admin', ...); // Enfoque 1
it('aprobar a la vez que el admin crea un plan con el mismo nombre: un solo plan y la solicitud aprobada o no_aplicable, nunca 500 ni pendiente', ...); // Enfoque 3, Promise.all
it('aprobar precio_especial pone monto y motivo; con monto null lo quita', ...);
it('la membresía cambió entre pedir y aprobar: no_aplicable "El plan del socio cambió…" y la nueva queda sin precio especial', ...); // Enfoque 2
it('aprobar congelar cuando el socio ya está vencido: no_aplicable con el mensaje de la ruta', ...);
it('una regla que responde 400 al aprobar cierra como no_aplicable con el mensaje del campo', ...); // Enfoque 4:
  // el migrador inserta una congelar con datos { desde: '2000-01-01', membresiaId } → resultado 'Elige una fecha entre el inicio del plan y hoy.'
it('datos guardados que ya no pasan el esquema: no_aplicable "Los datos de esta solicitud ya no son válidos. Pide de nuevo."', ...);
it('reactivar aprobado al día siguiente cuenta los días hasta el día de la aprobación', ...); // resolverSolicitud con ahora + 1 día
it('dos aprobadores a la vez sobre crear_plan: un solo plan, el otro recibe 409', ...);
it('el staff también aprueba; el entrenador no resuelve (403)', ...);
it('rechazar congelar no cambia la membresía y el entrenador ve el motivo en sus resueltas', ...);
```
- [ ] **Paso 2:** corre; fallan.
- [ ] **Paso 3:** implementa.
- [ ] **Paso 4:** el archivo en verde y `solicitudes-resolver.test.ts` (etapa 1) sigue en verde.
- [ ] **Paso 5:** commit "Aprobar ejecuta los cambios de planes y membresías con las reglas de hoy".

## Tarea 7 — Resumen con datos del momento

**Archivos:**
- Crear: `apps/api/src/modules/solicitudes/detalle.ts`
- Modificar: `apps/api/src/modules/solicitudes/servicio.ts` (`armarSolicitudes` agrega `detalle`)
- Test: ampliar `apps/api/tests/integracion/gestion/solicitudes-planes-resolver.test.ts` (bloque `describe('resumen')`)

**Produce:** `detallesDelMomento(tx: ClienteTx, filas: FilaSolicitud[], ahora: Date): Promise<Map<string, DetalleSolicitud | null>>` — dos consultas como máximo (planes por id; membresías no terminadas por socio, con su plan). Reglas:
- Etapa 1 → `null`.
- `crear_plan` → `{ clase: 'plan', actual: null, propuesto: planAGuardar(plan, null) }`.
- `editar_plan` → `propuesto: planAGuardar(plan, planDeHoy.duracionMeses)`; `actual` = plan de hoy solo si está pendiente.
- Tipos de membresía: los datos del momento (`plan`/`actual`; `vencimiento`; `congeladaDesde`/`dias`/`vencimientos`) solo si está pendiente **y** la membresía vigente es la de `datos.membresiaId`; si no, esos campos en `null`. `reactivar` usa `calcularReactivacion(…, hoyEnChile(ahora))`.

- [ ] **Paso 1: tests que fallan:**

```ts
it('editar_plan pendiente muestra el plan de hoy y lo propuesto; si el admin sube el precio, el resumen lo refleja', ...);
it('precio_especial muestra el plan, el precio especial de hoy y el nuevo', ...);
it('reactivar calcula días y vencimiento con la fecha de la consulta', ...);
it('una solicitud resuelta muestra lo pedido y deja en null los datos del momento', ...);
it('si la membresía cambió, los datos del momento son null', ...);
it('anular_pago y autorizar_ingreso tienen detalle null', ...);
```
- [ ] **Paso 2:** corre; fallan. **Paso 3:** implementa. **Paso 4:** en verde, más `solicitudes-servicio.test.ts`.
- [ ] **Paso 5:** commit "Muestra al aprobador lo que cambiaría con los datos de hoy".

## Tarea 8 — Panel: resumen y bandeja

**Archivos:**
- Modificar: `apps/admin/src/components/solicitudes/resumen.ts`, `apps/admin/src/components/solicitudes/bandeja.tsx` (solo si hace falta para mostrar un `detalle` de varias partes)
- Crear: `apps/admin/src/lib/pedir-aprobacion.ts`

**Produce:**
- `resumenDeSolicitud(s: Solicitud): { titulo: string; detalle: string | null }` cubre los siete tipos. Textos (español de Chile; fechas con `formatearFecha`, montos con `formatearPesos`, duración con `textoDuracion`):
  - `crear_plan`: "Crear el plan «Nombre»" · "$25.000 · 1 mes, máximo 3 por semana" .
  - `editar_plan`: "Cambiar el plan «Nombre de hoy»" · cambios unidos por " · ": "Precio: $25.000 → $30.000", "Duración: 1 mes → 2 meses", "Nombre: A → B", "Visitas por semana: sin límite → 3", "Pasa a inactivo"/"Pasa a activo" (solo puede aparecer si lo hizo un administrador; una solicitud pedida nunca cambia `activo`, decisión 13); sin `actual`: "Queda así: …"; sin diferencias: "Sin cambios respecto del plan de hoy."
  - `precio_especial`: "Precio especial de $20.000 para María P." o "Quitar el precio especial de María P."; con `plan`: "Plan Mensual: $25.000. Hoy paga $22.000."
  - `congelar`: "Congelar la membresía de María P. desde el 01-12-2026"; con `vencimiento`: "Vence el 20-12-2026; al reactivar se corre por los días congelados."
  - `reactivar`: "Reactivar la membresía de María P."; con `dias`: "Estuvo congelada 10 días: el vencimiento pasa del 20-12-2026 al 30-12-2026."
- `lineasDeCambioDePlan(actual: VistaPlan, propuesto: VistaPlan): string[]` (en `resumen.ts`).
- `pedir-aprobacion.ts`: `pedirAprobacion(cuerpo: CrearSolicitud): Promise<void>` (POST `/v1/solicitudes`), `AVISO_PEDIDO = 'Pedimos la aprobación al administrador.'` y `MENSAJE_PEDIDO_INCIERTO` (el texto de "resultado incierto" del diálogo de anular, movido aquí y usado también por él).

- [ ] **Paso 1:** implementa; `pnpm --filter @corexa/shared build`, `pnpm --filter @corexa/admin typecheck` y `lint`.
- [ ] **Paso 2:** revisa la bandeja en el navegador de desarrollo (escritorio y 390 px) con una solicitud de cada tipo creada por la API: sin desbordes, el motivo como texto.
- [ ] **Paso 3:** commit "La bandeja resume los pedidos de planes y membresías".

## Tarea 9 — Panel: pedir en Planes

**Archivos:**
- Modificar: `apps/admin/src/app/(panel)/planes/page.tsx`

**Comportamiento:**
- `puedePedir = tienePermiso(rol, 'solicitudes.crear')`. Quien tiene `planes.gestionar` no cambia. Quien solo puede pedir ve "Pedir plan nuevo" (encabezado) y "Pedir cambio" (cada tarjeta); descripción "Planes del gimnasio. Los cambios los aprueba un administrador.". Quien no tiene ninguno sigue en solo lectura.
- `FormularioPlan` recibe `modo: 'guardar' | 'pedir'`. En `pedir`: **no muestra el campo "Activo"** (envía el `activo` de hoy del plan, o `true` si es nuevo; decisión 13), un campo más "Motivo" (`maxLength` 300), valida el plan con `esquemaPlanEntrada` y el motivo con `esquemaAutorizacionIngreso.shape.motivo`, envía `{ tipo: 'crear_plan', plan, motivo }` o `{ tipo: 'editar_plan', planId, plan, motivo }` con `pedirAprobacion`, avisa `AVISO_PEDIDO` y **no** recarga la lista; el botón dice "Pedir aprobación"; título del diálogo "Pedir plan nuevo" / "Pedir cambio del plan". Los errores de campo `plan.<campo>` se muestran en `<campo>`; un 409 se muestra con el mensaje de la API; un resultado incierto, con `MENSAJE_PEDIDO_INCIERTO`.

- [ ] **Paso 1:** implementa; `typecheck` y `lint` del panel.
- [ ] **Paso 2:** commit "El entrenador pide crear o cambiar planes".

## Tarea 10 — Panel: pedir en la ficha (precio especial, congelar, reactivar)

**Archivos:**
- Modificar: `apps/admin/src/components/socios/precio-especial.tsx`, `apps/admin/src/components/socios/congelamiento.tsx`, `apps/admin/src/components/pagos/dialogo-anular-pago.tsx` (solo para usar `MENSAJE_PEDIDO_INCIERTO`)

**Comportamiento:**
- En ambos componentes: `puede` (directo) igual que hoy; `puedePedir = !puede && tienePermiso(rol, 'solicitudes.crear')`. `PrecioEspecial` ya no se oculta para quien puede pedir.
- Precio especial en modo pedir: "Pedir precio especial" / "Pedir cambio de precio" / "Pedir quitarlo"; el formulario envía `{ tipo: 'precio_especial', socioId, monto, motivo }`; quitar abre el diálogo con un campo "Motivo" (1–120) y envía `monto: null`; botón "Pedir aprobación".
- Congelar en modo pedir: "Pedir congelar" con el mismo formulario (`desde`, `motivo`) → `{ tipo: 'congelar', socioId, desde, motivo }`. Reactivar en modo pedir: "Pedir reactivar"; el diálogo suma "Motivo" (3–300) y dice "Si se aprueba, el vencimiento se correrá los días que estuvo congelada, contados hasta el día en que se apruebe." → `{ tipo: 'reactivar', socioId, motivo }`.
- Al pedir: aviso `AVISO_PEDIDO`, la ficha no cambia; 409 con el mensaje de la API; incierto con `MENSAJE_PEDIDO_INCIERTO`.

- [ ] **Paso 1:** implementa; `typecheck` y `lint` del panel.
- [ ] **Paso 2:** revisa en el navegador como entrenador (escritorio y 390 px) los tres botones y diálogos.
- [ ] **Paso 3:** commit "El entrenador pide precio especial, congelar y reactivar desde la ficha".

## Tarea 11 — E2E

**Archivos:**
- Crear: `apps/admin/e2e/solicitudes-planes.spec.ts` (estilo de `solicitudes.spec.ts`; usa `entrarComoAdmin` y `entrenadorConSesion`; escritorio y celular)

- [ ] **Paso 1:** escribe:

```ts
test('el entrenador pide un plan nuevo y el administrador lo aprueba: aparece en Planes', ...);
  // nombre único `Plan E2E ${Date.now()}`; la entrenadora no ve "Nuevo plan"; el admin ve "Crear el plan «…»" y aprueba
test('el entrenador pide un precio especial; el administrador ve el antes y el después y aprueba; la ficha lo muestra', ...);
  // al final el admin lo quita, para dejar la socia como estaba
test('el entrenador pide congelar; el administrador rechaza con motivo y ella lo ve en Mis solicitudes', ...);
```
- [ ] **Paso 2:** `cd apps/admin; pnpm exec playwright test e2e/solicitudes-planes.spec.ts` → pasan (con la base sin otra suite corriendo), y una segunda corrida seguida también.
- [ ] **Paso 3:** commit "Prueba de punta a punta de las solicitudes de planes y membresías".

## Tarea 12 — Documentación, verificación completa y publicación

**Archivos:**
- Modificar: `README.md` (_Roles del gimnasio_ → _Solicitudes de aprobación_: los cinco tipos, la huella que hace `no_aplicable`, reactivar cuenta hasta la aprobación, correo de respaldo para todo menos el ingreso), `CLAUDE.md` (**solo** "Estado del proyecto": etapa 3 lista; la tabla de §7 no se toca sin pedido del usuario)

- [ ] **Paso 1: verificación completa**, en este orden y de a una: `pnpm format`, `pnpm format:check`, `pnpm lint`, `pnpm --filter @corexa/shared build`, `pnpm --filter @corexa/api exec prisma generate`, `pnpm typecheck`, `pnpm test` (unitarios), integración **completa** (`pnpm exec vitest run --config vitest.integracion.config.ts`, una sola vez, sin E2E en paralelo), E2E completo (`cd apps/admin; pnpm exec playwright test`), `pnpm build`, `pnpm db:drift` sin diferencias. Cada uno debe terminar sin errores ni avisos.
- [ ] **Paso 2:** README y "Estado del proyecto" (qué se verificó, qué no: un celular real).
- [ ] **Paso 3: revisión final** de la rama con un revisor fresco (modelo más capaz), con el "Enfoque de revisión" y las "Decisiones"; un solo pase de arreglos, cada uno con un test que falle primero.
- [ ] **Paso 4: publicar** (con el OK del usuario, porque `main` es producción): rama `aprobaciones-etapa-3` → PR → CI y SonarCloud en verde → squash-merge a `main`. Render a veces no despliega solo: si el último commit no aparece, lanzar el despliegue a mano (`trigger_deploy`), **primero la API** (con la migración) y en seguida el panel. Verificar: migración `20261213000000_solicitudes_planes_y_membresias` aplicada, API y panel en vivo, `salud` 200, sin errores en los logs.
