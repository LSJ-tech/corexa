# Cobro automático mensual a los socios — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que un socio inscriba su tarjeta una vez y Mercado Pago le cobre cada periodo en su vencimiento, y que cada cargo se aplique solo en Corexa con las reglas de siempre.

**Architecture:** el gimnasio crea en su cuenta de Mercado Pago (token OAuth ya guardado) una suscripción (`preapproval`) por membresía. Corexa guarda el estado *deseado* de cada suscripción en `suscripciones_cobro`. Una sincronización fuera de transacción lleva ese estado a Mercado Pago: es un "outbox" marcado con `desalineada`. Cada cargo aprobado se convierte en una fila de `cobros_en_linea` ligada a la suscripción y se aplica con la función `aplicar` del cobro en línea, que llama a `registrarPago`.

**Tech Stack:** Fastify + Zod + Prisma 7.10.1 + PostgreSQL 18 con RLS, Next.js (leer `apps/admin/AGENTS.md`), Vitest y Playwright. Monorepo pnpm/Turborepo con Node 24 (`fnm use 24`).

**Spec:** `docs/superpowers/specs/2026-12-15-cobro-automatico-design.md` (aprobado el 2026-12-15). Se apoya en `docs/superpowers/specs/2026-12-13-pago-en-linea-design.md` y en el código de `apps/api/src/modules/cobro-en-linea/`.

## Global Constraints

- Reglas de cobro de CLAUDE.md §9 intactas. Cada cargo paga **un periodo**, sumado al vencimiento actual. El moroso debe el precio del plan.
- Toda tabla nueva lleva `gimnasio_id`, RLS `FOR ALL` con `USING` y `WITH CHECK`, llaves compuestas `(gimnasio_id, id)` con `ON UPDATE RESTRICT` y permisos mínimos (sin DELETE). Hay tests de aislamiento contra PostgreSQL real (CLAUDE.md §6).
- Mercado Pago se llama **siempre fuera de toda transacción**. A ningún aviso se le cree el contenido: todo se vuelve a consultar con el token del gimnasio.
- La tarjeta nunca pasa por Corexa. El correo del pagador solo va a Mercado Pago y a los avisos de cambio de monto.
- Subida de monto: rige en el primer cargo que cae **al menos 7 días** después del aviso (`DIAS_AVISO_SUBIDA = 7`). Una baja rige de inmediato. El cargo cae siempre en el vencimiento.
- Solo planes por meses (`duracionMeses` no nulo). El periodo de la suscripción es `duracionMeses` del plan.
- Función nueva `cobro_automatico`, separada de `cobro_en_linea`, más un interruptor por gimnasio (`cuentas_cobro.automatico_encendido`) apagado por defecto.
- `PAGOS_MODO=fake` simula suscripciones y cargos. En desarrollo y en tests nunca se llama a Mercado Pago real.
- Textos de la interfaz en español de Chile, de tú al socio. No cambiar `apps/admin/src/legal/*` ni `VERSION_TERMINOS` (eso espera la revisión legal).
- Repositorio público: ni credenciales ni datos reales en código, pruebas o documentos.
- Modelos: implementadores con **Sonnet** y revisión final con **Opus** (CLAUDE.md §2.13).
- Cada tarea termina con `pnpm format:check`, `pnpm lint` y `pnpm typecheck` en verde, más los tests que nombra. Las migraciones van con `pnpm db:drift` sin diferencias. El reset de integración solo corre contra `corexa_test`.

## Review Focus

1. **Doble cobro del mismo periodo:** el socio paga en recepción y el mismo día llega el cargo automático. Esperado: el cargo queda `por_revisar` y no mueve el vencimiento dos veces.
2. **Cargo tras cancelar:** la cancelación hacia Mercado Pago falló o llegó tarde, y aparece un cargo de una suscripción `cancelada` en Corexa. Esperado: `por_revisar` y nunca se aplica.
3. **Aviso de subida con poco plazo:** se sube el precio 2 días antes del cargo. Esperado: ese cargo con el monto anterior se aplica normal, y el nuevo monto rige desde el siguiente periodo.
4. **Reintento tardío:** Mercado Pago cobra 4 días después del vencimiento, con el socio vencido pero que debe un solo periodo. Esperado: se aplica. Si ya es moroso con precio especial y el cargo es al precio especial, esperado: `por_revisar`.
5. **Mercado Pago caído al congelar:** Esperado: la membresía se congela igual, la suscripción queda `desalineada` y la tarea la pausa después.

---

### Task 0: Confirmar Mercado Pago (bloquea todo lo demás)

Sin código de producto. Lo hace el usuario con cuentas de prueba, guiado por un script.

**Files:**
- Create: `apps/api/scripts/mp/probar-suscripcion.ts` (lee `MP_PRUEBA_TOKEN` del entorno, nunca de un archivo).
- Modify: `docs/superpowers/specs/2026-12-15-cobro-automatico-design.md` §8 (estado de cada punto).

- [ ] **Step 1:** escribir el script. Con el access token de un vendedor de prueba debe:
  1. crear una suscripción `pending` sin plan: CLP, `frequency` 1, `frequency_type` months, `start_date` en 2 días, `external_reference`, `payer_email` del comprador de prueba y `back_url`;
  2. imprimir el `init_point`;
  3. consultar la suscripción;
  4. hacer un `PUT` del monto, de `status: paused`, de `authorized` y de la fecha del próximo cargo;
  5. listar sus pagos autorizados.

  Imprime solo ids, estados, montos y fechas, nunca tokens.
- [ ] **Step 2:** el usuario lo corre con `MP_PRUEBA_TOKEN=... pnpm --filter @corexa/api exec tsx scripts/mp/probar-suscripcion.ts`, inscribe la tarjeta de prueba en el `init_point` y deja pasar el primer cargo.
- [ ] **Step 3:** anotar en la §8 del diseño cada punto como `CONFIRMADO` o `DESCARTADO`, con la evidencia: forma del aviso, nombres de campos, si mover la fecha funciona, reintentos y comisión.
- [ ] **Step 4: punto de control.** Si la §8.1 o la §8.2 salen mal (por ejemplo, Mercado Pago exige que el socio tenga cuenta propia), **se detiene el plan** y el diseño vuelve al usuario. Si la §8.4 dice que la fecha no se mueve, la Task 6 usa la rama "reinscribir".
- [ ] **Step 5:** fijar en el diseño `DIAS_HOLGURA_CARGO`, cuántos días antes del vencimiento puede llegar un cargo. Se propone 3 si la evidencia no dice otra cosa.
- [ ] **Step 6: Commit** `docs: resultados de la prueba de suscripciones de Mercado Pago` (script + diseño).

### Task 1: Tipos compartidos y función del plan

**Files:**
- Create: `packages/shared/src/esquemas/cobro-automatico.ts`, `packages/shared/src/cobro-automatico.ts`
- Modify: `packages/shared/src/funciones.ts`, `packages/shared/src/esquemas/cobro-en-linea.ts` (`MOTIVOS_COBRO`), `packages/shared/src/index.ts`
- Test: `packages/shared/src/cobro-automatico.test.ts`

**Interfaces:**
- Produces:
  - `FUNCIONES_PLAN = ['cobro_en_linea', 'cobro_automatico']`, `ETIQUETA_FUNCION.cobro_automatico = 'Cobro automático'`.
  - `ESTADOS_SUSCRIPCION_COBRO = ['pendiente','activa','pausada','cancelada'] as const` y `EstadoSuscripcionCobro`.
  - `DIAS_AVISO_SUBIDA = 7`, `DIAS_HOLGURA_CARGO` (valor de la Task 0).
  - `rigeDesdeSubida(p: { aviso: FechaISO; proximoCargo: FechaISO; periodoMeses: number; diaPago: number }): FechaISO`: el primer cargo que cae en `proximoCargo` o después, en pasos de `periodoMeses` con `sumarMesesConDia`, que sea `>= aviso + 7 días`.
  - `MOTIVOS_COBRO` suma `montoNoCorresponde: 'monto que no corresponde'`, `suscripcionCancelada: 'cobro automático cancelado'`, `fueraDeFecha: 'cargo fuera de fecha'`, `debeVarios: 'debe más de un periodo'`.
  - `esquemaInscripcionAutomatica = z.strictObject({ correo: <esquema de correo existente en campos.ts> })`.
  - `esquemaCobroAutomaticoSocio`, la vista del panel: `{ estado, monto, montoNuevo: number|null, rigeDesde: FechaISO|null, proximoCargo: FechaISO|null, desalineada: boolean, periodoMeses: number }`.
  - `esquemaEstadoPagina` (página pública): suma `automatico` a los tipos `al_dia` y `puede_pagar`:
    - `{ tipo: 'disponible', monto, periodoMeses, desde: FechaISO }`;
    - `{ tipo: 'activo', monto, proximoCargo: FechaISO|null }`;
    - `{ tipo: 'ponte_al_dia' }`;
    - `null` cuando no aplica.

- [ ] **Step 1: tests que fallan** en `cobro-automatico.test.ts`:
  - `rigeDesdeSubida({aviso:'2027-03-08', proximoCargo:'2027-03-10', periodoMeses:1, diaPago:10})` da `'2027-04-10'`.
  - Con aviso `'2027-03-01'` da `'2027-03-10'`.
  - Con aviso `'2027-03-03'` (justo 7 días) da `'2027-03-10'`.
  - `diaPago:31` con próximo cargo `'2027-01-31'` y aviso `'2027-01-28'` da `'2027-02-28'`.
  - `periodoMeses:3` salta de 3 en 3 meses.
- [ ] **Step 2:** `pnpm --filter @corexa/shared test cobro-automatico`. Esperado: FAIL, la función no existe.
- [ ] **Step 3:** implementar y exportar desde `index.ts`.
- [ ] **Step 4:** el test pasa, junto con `pnpm --filter @corexa/shared test` completo y `pnpm --filter @corexa/shared build` (la API y el panel consumen `dist`).
- [ ] **Step 5: Commit** `feat(shared): tipos del cobro automático y regla de aviso de 7 días`.

### Task 2: Base de datos

**Files:**
- Create: `apps/api/prisma/migrations/20261220000000_cobro_automatico/migration.sql`
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/modules/socios/eliminar-datos.ts` y las rutinas de seed y E2E que borran `cobros_en_linea` (agregar `suscripciones_cobro` antes)
- Test: `apps/api/tests/integracion/seguridad/cobro-automatico-aislamiento.test.ts`, `apps/api/tests/integracion/gestion/cobro-automatico-datos.test.ts`

**Interfaces:**
- Produces:
  - Modelo `SuscripcionCobro` (`suscripciones_cobro`):
    - Columnas `id`, `gimnasio_id`, `membresia_id`, `enlace_id`, `proveedor_suscripcion_id varchar(80) null`, `correo_pagador varchar(254)`, `monto int > 0`, `monto_nuevo int null` y `rige_desde date null` (los dos nulos o los dos con valor), `periodo_meses smallint > 0`, `proximo_cargo date null`, `estado varchar(12)` (CHECK con los 4 estados), `desalineada boolean default false`, `sincronizada_en timestamptz null`, `motivo_cancelacion varchar(60) null`, `cancelada_por uuid null`, `cancelada_en timestamptz null`, `creado_en` y `actualizado_en`.
    - Índice único parcial `(gimnasio_id, membresia_id) WHERE estado <> 'cancelada'`.
    - Únicos `(gimnasio_id, id)` y `(gimnasio_id, proveedor_suscripcion_id)`.
  - `cobros_en_linea.suscripcion_id uuid null`, con FK compuesta a `suscripciones_cobro`.
  - `cuentas_cobro.automatico_encendido boolean default false`, con un CHECK que lo permite solo si `encendido`.
  - CHECK de `planes_comerciales.funciones` ampliado a `ARRAY['cobro_en_linea','cobro_automatico']`.
  - Permisos `SELECT, INSERT, UPDATE` a `corexa_aplicacion`. RLS como `cobros_en_linea`.
  - `eliminarDatosDeSocio` deja las suscripciones del socio en `cancelada`, `desalineada = true` (para cancelar en Mercado Pago) y `correo_pagador = ''`.

- [ ] **Step 1: tests que fallan:**
  - Aislamiento: el gimnasio A no lista, no crea y no actualiza suscripciones de B. Sin contexto no se ve ninguna.
  - Una segunda suscripción no cancelada de la misma membresía falla por el índice único.
  - `monto_nuevo` sin `rige_desde` falla.
  - Eliminar los datos de un socio deja su suscripción cancelada y sin correo.
- [ ] **Step 2:** correr esos tests. Esperado: FAIL, la tabla no existe.
- [ ] **Step 3:** escribir la migración y el schema, siguiendo `20261218000100` y el resto del cobro en línea como modelo de RLS y permisos.
- [ ] **Step 4:** `pnpm db:drift` sin diferencias y los tests en verde.
- [ ] **Step 5: Commit** `feat(bd): suscripciones de cobro automático`.

### Task 3: Proveedor: suscripciones en `ProveedorPagos`

**Files:**
- Modify: `apps/api/src/modules/cobro-en-linea/proveedor.ts`, `mercado-pago.ts`, `fake.ts`
- Test: `apps/api/tests/unit/mercado-pago.test.ts`, `apps/api/tests/unit/proveedor-fake.test.ts` (crear si no existe)

**Interfaces:**
- Produces (en `proveedor.ts`):
  ```ts
  export type EstadoSuscripcionProveedor = 'pendiente' | 'activa' | 'pausada' | 'cancelada' | 'otro';
  export interface DatosSuscripcionProveedor {
    referencia: string; titulo: string; monto: number; periodoMeses: number;
    inicio: FechaISO; correoPagador: string; urlAviso: string; urlVuelta: string;
  }
  export interface SuscripcionProveedor {
    id: string; estado: EstadoSuscripcionProveedor; monto: number;
    referencia: string | null; vendedorId: string | null; proximoCargo: FechaISO | null;
  }
  // PagoProveedor suma: suscripcionId: string | null
  // ProveedorPagos suma:
  crearSuscripcion(token: string, d: DatosSuscripcionProveedor): Promise<{ suscripcionId: string; urlInscripcion: string }>;
  consultarSuscripcion(token: string, id: string): Promise<SuscripcionProveedor | null>;
  actualizarSuscripcion(token: string, id: string, c: { monto?: number; estado?: 'activa' | 'pausada' | 'cancelada'; proximoCargo?: FechaISO }): Promise<void>;
  /** El aviso de un cargo de suscripción, convertido en el pago que lo respalda. */
  consultarCargo(token: string, cargoId: string): Promise<PagoProveedor | null>;
  buscarCargos(token: string, suscripcionId: string): Promise<PagoProveedor[]>;
  ```
- El fake guarda suscripciones en memoria y expone para las pruebas:
  - `simularCargo(suscripcionId, { estado, monto?, fecha? }): PagoProveedor`;
  - `fallarSiguiente(transitorio: boolean)`.

- [ ] **Step 1: tests que fallan** con `fetch` simulado, igual que los de `mercado-pago.test.ts`:
  - la creación envía los campos que confirmó la Task 0 y devuelve `init_point`;
  - los estados se traducen (`pending`, `authorized`, `paused`, `cancelled`);
  - un 404 da `null`;
  - un 429 o un 5xx da `ErrorProveedorPagos(true)` y un 400 da `ErrorProveedorPagos(false)`;
  - un pago de suscripción trae `suscripcionId`.

  Fake: `simularCargo` deja un pago que `consultarCargo` devuelve.
- [ ] **Step 2:** correrlos. Esperado: FAIL.
- [ ] **Step 3:** implementar con los nombres de campos de la Task 0, todo dentro de `mercado-pago.ts`.
- [ ] **Step 4:** tests en verde.
- [ ] **Step 5: Commit** `feat(api): suscripciones en el proveedor de pagos`.

### Task 4: Inscripción y cancelación desde la página del socio

**Files:**
- Create: `apps/api/src/modules/cobro-automatico/inscripcion.ts`, `apps/api/src/modules/cobro-automatico/sincronizar.ts`
- Modify: `apps/api/src/modules/cobro-en-linea/rutas-publicas.ts`, `cuenta.ts` (interruptor y `gimnasioPuedeCobrarAutomatico`), `rutas-cuenta.ts`, `apps/api/src/modules/cobro-en-linea/rutas-avisos.ts`
- Test: `apps/api/tests/integracion/gestion/cobro-automatico-inscripcion.test.ts`

**Interfaces:**
- Consumes: Task 1 (`esquemaEstadoPagina.automatico`, `esquemaInscripcionAutomatica`), Task 2 (modelo) y Task 3 (proveedor).
- Produces:
  - `gimnasioPuedeCobrarAutomatico(tx, gimnasioId): Promise<boolean>`: función `cobro_automatico` en el plan, cuenta conectada, `encendido` y `automatico_encendido`.
  - `opcionAutomatica(tx, socioId): Promise<EstadoPagina['automatico']>`:
    - `disponible` si el estado es `al_dia` o `por_vencer`, el plan es por meses y no tiene suscripción no cancelada;
    - `activo` si tiene una `activa` o `pausada`;
    - `ponte_al_dia` si está vencido o moroso sin una;
    - `null` en otro caso.
  - `inscribir(tx, p: { gimnasioId; enlaceId; socioId; correo; ahora }): Promise<SuscripcionCobro>`: vuelve a revisar `opcionAutomatica` con la membresía bloqueada (`FOR UPDATE`, como `crearCobro`). Crea la fila `pendiente` con `monto` = precio de un periodo (`deudaDeFila`), `periodo_meses` y `proximo_cargo` = vencimiento. Reutiliza una `pendiente` de menos de 1 hora.
  - `cancelarDesdeSocio(tx, p: { enlaceId; socioId; ahora })`: deja `cancelada` y `desalineada = true`, con motivo `'socio'`.
  - `sincronizarSuscripcion(deps, gimnasioId, suscripcionId): Promise<void>` en `sincronizar.ts`:
    - lleva a Mercado Pago lo que dice la fila (crear si falta `proveedor_suscripcion_id`, monto, estado, `proximo_cargo`);
    - lo hace fuera de transacción;
    - después marca `desalineada = false` y `sincronizada_en`.
  - Rutas públicas:
    - `GET /pagar/:codigo` suma `automatico`;
    - `POST /pagar/:codigo/automatico` con `{ correo }` crea la fila, sincroniza y responde `{ urlInscripcion }`;
    - `POST /pagar/:codigo/automatico/cancelar` responde `{ cancelado: true }`.

    Las dos POST usan el mismo límite que `/cobros`.
  - Aviso: `rutas-avisos.ts` acepta también el tema de suscripción que confirmó la Task 0. Consulta la suscripción con el token del gimnasio y, si Mercado Pago la tiene autorizada y la referencia es de ese gimnasio, la pasa a `activa`. Si Mercado Pago la canceló, queda `cancelada` con motivo `'mercado_pago'`.
  - Auditoría sin datos personales (ni el correo): `cobro_automatico.inscribir`, `.activar` y `.cancelar` (con el motivo `socio`, `mercado_pago` o `gimnasio`).
  - Interruptor: `PUT /v1/cobro-en-linea/cuenta/automatico { encendido: boolean }`, solo admin y no soporte (igual que `cambiarEncendido`), auditado como `cobro_automatico.encender` o `.apagar`.

- [ ] **Step 1: tests que fallan** (proveedor fake):
  - socio al día con plan por meses ve `disponible`;
  - socio vencido ve `ponte_al_dia`;
  - plan por días da `null`;
  - sin la función o con el interruptor apagado da `null`;
  - inscribir crea `pendiente` y devuelve la URL;
  - un segundo inscribir reutiliza;
  - el aviso de autorizada la deja `activa`;
  - cancelar la deja `cancelada` y el fake la ve cancelada;
  - el correo inválido da 400;
  - el enlace revocado da `no_disponible`;
  - el aviso de otra cuenta no cambia nada.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** tests en verde, junto con los de `cobro-pagina` y `cobro-cuenta` existentes.
- [ ] **Step 5: Commit** `feat(api): inscribir y cancelar el cobro automático`.

### Task 5: Cargos: confirmar y aplicar

**Files:**
- Create: `apps/api/src/modules/cobro-automatico/cargos.ts`
- Modify: `apps/api/src/modules/cobro-en-linea/confirmar.ts` (exportar `aplicar`, `porRevisar` y `credencialDe`; en `confirmarPorAviso`, si `pago.suscripcionId !== null`, delegar), `rutas-avisos.ts` (tema de cargo), `apps/api/src/modules/recordatorios/ejecutar.ts` (`revisarCobros` también llama a `revisarSuscripciones`)
- Test: `apps/api/tests/integracion/gestion/cobro-automatico-cargos.test.ts`

**Interfaces:**
- Produces:
  - `confirmarCargo(deps: DependenciasConfirmacion, p: { gimnasioId: string; pago: PagoProveedor; vendedorId: string }): Promise<ResultadoConfirmacion>`.
  - `revisarSuscripciones(deps, gimnasioId, alFallar?): Promise<number>`: para cada suscripción `activa` o `pausada` consulta su estado y sus cargos de los últimos 10 días, y sincroniza las `desalineada`.
- Algoritmo de `confirmarCargo`, todo en una transacción y con la membresía `FOR UPDATE`:
  1. Si ya existe un cobro con ese `proveedor_pago_id`, devolver `sin_cambios`. El único `(gimnasio_id, proveedor_pago_id)` es la red de seguridad.
  2. Si el pago no está aprobado, devolver `rechazado` y no crear nada.
  3. Buscar la suscripción por `pago.suscripcionId`. Si no existe, devolver `sin_cambios`.
  4. Crear el cobro: `estado 'creado'`, `periodos 1`, `monto = pago.monto`, `vencimientoBase` = vencimiento actual, `planId` actual, `enlaceId` de la suscripción, `suscripcionId` y `expiraEn = ahora`.
  5. Pasa a `porRevisar` con el motivo que corresponda, en este orden:
     - suscripción `cancelada` o gimnasio sin `cobro_automatico`: `suscripcionCancelada`;
     - moneda, vendedor o monto que no coincide con el pago: los motivos que ya existen;
     - membresía no `activa` o plan distinto del de la suscripción: `cambio`;
     - deuda (`deudaDeFila`) de más de 1 periodo: `debeVarios`;
     - fecha del cargo (hoy en Chile) antes de `vencimiento − DIAS_HOLGURA_CARGO`: `fueraDeFecha`;
     - monto distinto de lo que corresponde hoy (`precioPorPeriodo` de la deuda; si hay `monto_nuevo` y la fecha del cargo es anterior a `rige_desde`, también vale `monto`): `montoNoCorresponde`.
  6. Si no cayó en ninguno, llamar a `aplicar(tx, cobro, pago, ahora)`. Si quedó `aplicado` y hay `monto_nuevo` con `rige_desde` igual al nuevo vencimiento, pasar `monto_nuevo` a `monto`, limpiar `monto_nuevo` y `rige_desde`, y marcar `desalineada`. Siempre actualizar `proximo_cargo` al nuevo vencimiento.

- [ ] **Step 1: tests que fallan** con el fake y `simularCargo`:
  - cargo aprobado en el vencimiento: aplicado, el vencimiento avanza 1 periodo y queda el aviso de pago recibido;
  - el mismo cargo dos veces y dos avisos simultáneos (`Promise.all`): un solo pago;
  - pago en recepción antes del cargo: `por_revisar` con motivo `cambio`;
  - suscripción cancelada: `suscripcionCancelada`;
  - moroso con precio especial y cargo al precio especial: `montoNoCorresponde`;
  - reintento 4 días después del vencimiento con deuda de 1: aplicado;
  - debe 2 periodos: `debeVarios`;
  - cargo 10 días antes del vencimiento: `fueraDeFecha`;
  - subida pendiente con cargo antes de `rige_desde` al monto viejo: aplicado y después pasa al monto nuevo;
  - cargo rechazado: nada cambia;
  - la tarea encuentra un cargo cuyo aviso no llegó y lo aplica;
  - un cargo de la cuenta de otro gimnasio no se aplica.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** tests en verde, junto con `cobro-confirmar` y `cobro-revision` existentes, que no deben cambiar.
- [ ] **Step 5: Commit** `feat(api): aplicar los cargos del cobro automático`.

### Task 6: Mantener alineadas las suscripciones

**Files:**
- Create: `apps/api/src/modules/cobro-automatico/alinear.ts`
- Modify:
  - `apps/api/src/modules/socios/acciones-membresia.ts` (`congelarMembresia`, `reactivarMembresia`, `cambiarPrecioEspecial`);
  - `apps/api/src/modules/socios/cambiar-plan.ts`;
  - `apps/api/src/modules/planes/servicio.ts` (`editarPlan`: precio o `duracionMeses`);
  - `apps/api/src/modules/pagos/servicio.ts` (`anularPago`);
  - los lugares donde un socio se desactiva o una membresía termina;
  - `apps/api/src/modules/plataforma/guardar-suscripcion.ts` (pasar a un plan sin `cobro_automatico` cancela todas);
  - `apps/api/src/modules/cobro-en-linea/cuenta.ts` (`desconectarCuenta` responde 409 con suscripciones `activa` o `pausada`);
  - las rutas de esas acciones, que llaman a `sincronizarPendientes` después del commit.
- Test: `apps/api/tests/integracion/gestion/cobro-automatico-alinear.test.ts`

**Interfaces:**
- Produces:
  - `alinearMembresia(tx: ClienteTx, membresiaId: string, cambio: CambioMembresia, ahora: Date): Promise<void>`. `CambioMembresia` es `'congelar' | 'reactivar' | 'precio' | 'vencimiento' | 'cancelar'`. Lee la membresía actual y escribe en su suscripción no cancelada el estado deseado, marcándola `desalineada`. No llama a Mercado Pago.
    - `congelar`: `pausada`.
    - `reactivar` y `vencimiento`: `proximo_cargo` igual al vencimiento actual.
    - `precio`: compara el precio de un periodo hoy con `monto`. Si baja, cambia `monto` de inmediato. Si sube, deja `monto_nuevo` y `rige_desde = rigeDesdeSubida(...)`, y reserva el correo de aviso (Task 7).
    - `cancelar`: `cancelada` con motivo.
    - Si la §8.4 dijo que la fecha no se mueve, `reactivar` y `vencimiento` se tratan como `cancelar` con motivo `'reinscribir'` y su correo (Task 7).
  - `alinearPlan(tx, planId, ahora)`: aplica `precio` o `cancelar` (si dejó de ser por meses) a cada membresía del plan con suscripción.
  - `cancelarTodasDelGimnasio(tx, motivo)`.
  - `sincronizarPendientes(deps, gimnasioId): Promise<void>`: recorre las `desalineada` con `sincronizarSuscripcion`. Un `monto_nuevo` solo se envía a Mercado Pago cuando `proximo_cargo === rige_desde`.
  - Una falla del proveedor nunca deshace el cambio en Corexa.

- [ ] **Step 1: tests que fallan**, cada uno verificando el estado final en el fake después de `sincronizarPendientes`:
  - congelar la pausa y reactivar la reanuda con el nuevo `proximo_cargo`;
  - anular el último pago mueve `proximo_cargo` atrás;
  - cambiar de plan cancela;
  - bajar el precio cambia el monto ya;
  - subirlo 2 días antes del cargo deja `rige_desde` en el periodo siguiente;
  - editar el precio de un plan alcanza a todas sus suscripciones;
  - desactivar al socio cancela;
  - el superadmin pasa el gimnasio a Básico y se cancelan todas;
  - desconectar con suscripciones activas da 409;
  - con el fake en `fallarSiguiente(true)`, el congelamiento se guarda, la suscripción queda `desalineada` y la tarea la sincroniza después.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** implementar. Las llamadas en los servicios existentes son una línea cada una, dentro de la transacción que ya tienen.
- [ ] **Step 4:** tests en verde y la integración completa sin regresiones (`pnpm --filter @corexa/api test:integracion`).
- [ ] **Step 5: Commit** `feat(api): las suscripciones siguen los cambios de la membresía`.

### Task 7: Avisos al socio

**Files:**
- Modify: `apps/api/src/modules/recordatorios/generar.ts` (sin preventivo con suscripción `activa`), las plantillas de correo existentes (correo nuevo `cambio_monto_automatico`, y `reinscribir_automatico` si aplica la rama de la Task 6), `apps/api/src/modules/cobro-automatico/alinear.ts` (reservar el correo)
- Test: `apps/api/tests/integracion/gestion/cobro-automatico-avisos.test.ts`, `apps/api/tests/unit/diseno-correo.test.ts`

**Interfaces:**
- El correo de subida va a `correo_pagador`, no al correo del socio. No necesita el consentimiento de avisos de cobranza: inscribirse es el consentimiento para este aviso (diseño §6.1). Texto: *"Hola {nombre}, desde el {rige_desde} tu cobro automático en {gimnasio} será de {monto_nuevo} (antes {monto}). Si no estás de acuerdo, puedes cancelarlo en {enlace}."*
- Sale con el mismo mecanismo de reserva e idempotencia que `enviarBienvenidaSocio`. La clave es `suscripcion + rige_desde`. Si falla, se reintenta en la tarea, y nunca bloquea el cambio de precio.
- **Si el correo no sale antes de `rige_desde − 7 días`**, se recalcula `rige_desde` al periodo siguiente. Nunca se cobra un monto mayor sin 7 días de aviso.

- [ ] **Step 1: tests que fallan:**
  - socio `por_vencer` con suscripción `activa`: sin preventivo;
  - sin suscripción: preventivo igual que hoy;
  - suscripción `pausada` o `cancelada`: preventivo igual que hoy;
  - subir el precio reserva un correo y no dos si se sube dos veces el mismo día;
  - correo caído hasta pasado el plazo corre `rige_desde` un periodo;
  - el texto del correo no lleva RUT ni teléfono.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** tests en verde y `recordatorios` sin regresiones.
- [ ] **Step 5: Commit** `feat(api): avisos del cobro automático`.

### Task 8: Panel y página del socio

**Files:**
- Modify:
  - `apps/admin/src/app/pagar/[codigo]/page.tsx` y `resultado/` (opción, correo, texto de la §5, cancelar, "activado" o "no se pudo activar"; un socio con cobro activo que quedó vencido ve también "Pagar");
  - `apps/admin/src/app/(panel)/socios/[id]/` (tarjeta "Cobro automático" con estado, monto, próximo cargo, subida pendiente, "desalineada" y botón cancelar);
  - `apps/admin/src/app/(panel)/socios/page.tsx` (filtro);
  - `apps/admin/src/components/pagos/dialogo-registrar-pago.tsx` (aviso);
  - `apps/admin/src/components/cobro-en-linea/tarjeta-configuracion.tsx` (interruptor);
  - la lista de cobros por revisar (etiqueta "Automático" y los motivos nuevos);
  - `apps/admin/src/components/plataforma/dialogo-suscripcion.tsx` (al quitar la función: *"Se cancelarán N cobros automáticos"*).
- Modify API para el panel:
  - el detalle del socio suma `cobroAutomatico: esquemaCobroAutomaticoSocio | null`;
  - `GET /v1/socios?cobroAutomatico=si`;
  - `POST /v1/socios/:id/cobro-automatico/cancelar`, con permiso `pagos.anular` (admin y staff; el entrenador solo ve), auditado como `cobro_automatico.cancelar`;
  - el conteo para el superadmin en la vista previa del cambio de plan.
- Test: `apps/admin/e2e/cobro-automatico.spec.ts` (escritorio y celular, con `PAGOS_MODO=fake` como `pago-en-linea.spec.ts`).

- [ ] **Step 1: E2E que falla:**
  - el admin enciende el interruptor;
  - el socio al día abre su enlace, elige "Pagar automático", escribe el correo y vuelve con "Cobro automático activado" (el fake autoriza);
  - la ficha muestra "Cobro automático activo";
  - un cargo simulado mueve el vencimiento;
  - registrar un pago a mano muestra el aviso;
  - el admin cancela desde la ficha y la página del socio ya no lo muestra activo;
  - sin desborde a 360 px;
  - el entrenador ve la tarjeta pero no el botón.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** implementar con los componentes existentes (`Tarjeta`, `TituloPanel`, `Boton`, `Etiqueta`).
- [ ] **Step 4:** E2E en verde y los E2E de `pago-en-linea`, `suscripcion` y `pedir-pro` sin regresiones.
- [ ] **Step 5: Commit** `feat(admin): cobro automático en la página del socio y en el panel`.

### Task 8B: Invitación desde recepción (diseño §5, agregada el 2026-12-15)

**Files:**
- Create: `apps/api/src/modules/cobro-automatico/invitacion.ts`
- Modify:
  - `apps/api/src/modules/socios/` (alta: campo opcional `invitarCobroAutomatico`; ruta nueva de la ficha);
  - las plantillas de correo (correo nuevo `invitacion_automatico`, con el mismo diseño de los demás);
  - `apps/admin/src/components/socios/` (casilla en "Nuevo socio") y `apps/admin/src/app/(panel)/socios/[id]/` (botón en la ficha).
- Test: `apps/api/tests/integracion/gestion/cobro-automatico-invitacion.test.ts`, `apps/api/tests/unit/diseno-correo.test.ts`, y un caso en `apps/admin/e2e/cobro-automatico.spec.ts`.

**Interfaces:**
- Consumes: `opcionAutomatica` y `gimnasioPuedeCobrarAutomatico` (Task 4), el enlace de pago del socio (cobro en línea), el envío de correos con reserva e idempotencia (como `enviarBienvenidaSocio`).
- Produces:
  - `invitarCobroAutomatico(deps, gimnasioId, socioId, usuarioId): Promise<'enviada' | 'ya_enviada_hoy' | 'no_disponible' | 'sin_correo'>`. Revisa la opción y el consentimiento de correo, crea el enlace si falta y reserva el correo con la clave `socio + fecha de Chile`. El correo sale fuera de la transacción y nunca bloquea nada.
  - `POST /v1/socios` acepta `invitarCobroAutomatico?: boolean`; si viene en `true`, se invita después del commit del alta (con el primer pago ya aplicado, si lo hubo).
  - `POST /v1/socios/:id/cobro-automatico/invitar`, con permiso `pagos.registrar` (administrador, staff y entrenador). Responde `{ resultado }`; 409 con mensaje claro para `no_disponible` o `sin_correo`.
  - El detalle del socio suma `puedeInvitarCobroAutomatico: boolean` para mostrar el botón.
  - Auditoría `cobro_automatico.invitar`, sin el correo.

- [ ] **Step 1: tests que fallan:**
  - alta con la casilla y "paga ahora": sale un correo con el enlace a `/pagar/<código>`;
  - alta sin correo o sin consentimiento: no sale nada y el alta se guarda;
  - plan por días o vencimiento hoy: `no_disponible`;
  - segundo envío el mismo día: `ya_enviada_hoy`, un solo correo;
  - socio con suscripción vigente: `no_disponible`;
  - el correo no lleva RUT ni teléfono;
  - el gimnasio B no puede invitar a un socio de A;
  - E2E: la casilla aparece solo con el interruptor encendido y un plan por meses; el botón de la ficha envía y muestra el resultado.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** tests en verde, sin regresiones en el alta de socios.
- [ ] **Step 5: Commit** `feat: invitación al cobro automático desde recepción`.

### Task 9: Documentación y cierre

**Files:**
- Modify: `README.md` (sección "Cobro automático": cómo se enciende, qué ve cada uno y qué hacer con cada motivo por revisar), `CLAUDE.md` (solo "Estado del proyecto"), `docs/superpowers/specs/2026-12-15-cobro-automatico-design.md` (texto propuesto de términos y aviso de privacidad, **sin aplicarlo**)

- [ ] **Step 1:** escribir las secciones.
- [ ] **Step 2:** verificación completa: format, lint, typecheck, build, unitarios, integración, E2E y `db:drift`.
- [ ] **Step 3: Commit** `docs: cobro automático`.
- [ ] **Step 4:** PR a `main` sin fusionar. Publicar requiere el OK del usuario. La función `cobro_automatico` no se agrega al Pro en producción hasta la prueba real pequeña: el usuario inscribe su tarjeta en el gimnasio de prueba con un plan de $500, deja pasar dos cargos, devuelve uno y cancela.
