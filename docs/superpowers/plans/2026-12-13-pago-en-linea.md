# Pago en línea (Mercado Pago) y plan Pro — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el socio de un gimnasio con plan Pro pague su mensualidad desde un enlace con Mercado Pago y su vencimiento se mueva solo, sin que la plata pase por Corexa.

**Architecture:** El plan comercial del gimnasio lleva una lista de funciones extra (`cobro_en_linea`), que se revisa en el servidor. Cada gimnasio conecta su cuenta de Mercado Pago por OAuth; los tokens se guardan cifrados. El socio abre `/pagar/<código>`, el servidor calcula el monto con las reglas de siempre, guarda un *cobro* y crea una preferencia de Checkout Pro en la cuenta del gimnasio. La confirmación (aviso de Mercado Pago, vuelta del socio o tarea programada) siempre consulta el pago a Mercado Pago y lo aplica con `registrarPago`. Si algo cambió entre medio, el cobro queda por revisar.

**Tech Stack:** Fastify + Zod + Prisma 7 + PostgreSQL 18 (RLS), Next.js (App Router) en `apps/admin`, `packages/shared`, Vitest, Playwright. Mercado Pago por `fetch`, sin SDK.

**Spec:** `docs/superpowers/specs/2026-12-13-pago-en-linea-design.md` (aprobado el 2026-12-13, incluida la §12 de planes Básico y Pro).

## Global Constraints

- Rama nueva `pago-en-linea` desde la rama actual. `main` es producción: nada llega ahí sin el OK del usuario.
- **Commits:** al cerrar cada tarea, mostrar los archivos y el mensaje, y esperar el OK del usuario (CLAUDE.md §2), salvo que autorice commitear durante la sesión. Push y publicación, siempre con su OK.
- Los tests de integración resetean `corexa_test`: pedir el consentimiento por sesión con AskUserQuestion y pasar el texto exacto en `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`. No correr dos suites a la vez sobre la misma base.
- Repositorio público: ni credenciales ni datos reales en código, tests, docs o capturas.
- Reglas de cobro sin cambios (CLAUDE.md §9): el monto sale de `deudaDeMembresia` y el pago se aplica con `registrarPago`. No se crea una segunda forma de mover vencimientos.
- El navegador nunca manda el monto.
- Toda tabla nueva lleva `gimnasio_id`, RLS con `USING` y `WITH CHECK`, `ON UPDATE RESTRICT`, sin permiso de DELETE. Entra al inventario de `tests/integracion/seguridad/invariantes.test.ts` y, si tiene llaves RESTRICT hacia usuarios o gimnasios, a `borrarSeedAnterior` en `prisma/seed/sembrar.ts`.
- Los tokens de Mercado Pago no salen nunca en respuestas, logs ni auditoría.
- Textos de la interfaz en español de Chile, sin términos técnicos. Montos con `formatearPesos` y fechas `dd-mm-aaaa`.
- Variables nuevas: `PAGOS_MODO` (`apagado` | `fake` | `real`; por defecto `fake`, y `apagado` en producción; `real` prohibido con `NODE_ENV=test`), `MP_CLIENT_ID`, `MP_CLIENT_SECRET`, `MP_CLAVE_CIFRADO` (32 bytes en base64), `MP_WEBHOOK_SECRET` (opcional).
- Nombre de la función de plan: `cobro_en_linea`.
- Migraciones nuevas con fecha posterior a `20261217000000`.
- Modelos (CLAUDE.md §2.13): Sonnet programa; los subagentes de solo lectura van con Haiku.

**Antes de la Tarea 3:** confirmar en la documentación de Mercado Pago lo que quedó abierto en la §8 del diseño. El sitio rechaza la lectura automática, así que el usuario pega las páginas o se abre en un navegador:

1. Nombres de los campos de la preferencia: `external_reference`, `notification_url`, `back_urls`, `auto_return`, `binary_mode`, `expires`, `expiration_date_to`, `payment_methods.excluded_payment_types`.
2. `GET /v1/payments/{id}` y `GET /v1/payments/search?external_reference=`: campos `status`, `transaction_amount`, `currency_id`, `collector_id`, `external_reference`, y los estados `refunded` y `charged_back`.
3. Si los avisos de un pago creado con el token de un vendedor traen `x-signature`, y con qué secreto se firman.
4. OAuth: URL de autorización, parámetro `state`, `POST /oauth/token` con `authorization_code` y `refresh_token`, y el campo `user_id` de la respuesta.

Anotar las respuestas en la §8 del diseño. Si algo cambia, se ajusta solo `mercado-pago.ts` (Tarea 3).

## Review Focus

1. **Mercado Pago avisa dos veces, o el aviso y la vuelta del socio llegan a la vez:** el pago se aplica una sola vez. Lo cubren el índice único `(gimnasio_id, proveedor_pago_id)` y el bloqueo de la membresía. Test en la Tarea 9.
2. **El socio pagó en recepción después de abrir el enlace y antes de pagar en línea:** no se aplica el segundo pago y el cobro queda `por_revisar` con motivo "ya cambió el vencimiento". Test en la Tarea 9.
3. **Pago aprobado con otro monto, otra moneda o en la cuenta de otro vendedor:** no se aplica y queda `por_revisar` con un motivo. Un pago de la cuenta de otro gimnasio nunca se aplica. Test en la Tarea 9.
4. **El gimnasio baja a Básico con un cobro ya pagado:** el pago se aplica igual, porque la plata llegó, pero no se pueden crear cobros nuevos. Test en la Tarea 9.
5. **Moroso con precio especial:** el monto en línea es el del plan, no el especial, y al aplicar el pago se quita el especial, igual que en recepción. Test en la Tarea 8 (monto) y en la Tarea 9 (aplicación).

---

### Task 1: Funciones del plan comercial (Básico y Pro)

**Files:**
- Create: `apps/api/prisma/migrations/20261218000000_funciones_plan_comercial/migration.sql`
- Modify: `apps/api/prisma/schema.prisma` (`PlanComercial.funciones String[]`)
- Create: `packages/shared/src/funciones.ts` (+ export en `index.ts`)
- Modify: `packages/shared/src/esquemas/plataforma.ts`, `apps/api/src/modules/plataforma/rutas.ts` (crear y editar plan comercial)
- Create: `apps/api/src/modules/plataforma/funciones.ts`
- Modify: `apps/admin/src/app/(panel)/planes-comerciales/page.tsx` (casilla "Cobro en línea")
- Test: `packages/shared/src/funciones.test.ts`, `apps/api/tests/integracion/gestion/funciones-plan.test.ts`

**Interfaces:**
- Produces: `FUNCIONES_PLAN = ['cobro_en_linea'] as const`, `type FuncionPlan`, `ETIQUETA_FUNCION: Record<FuncionPlan, string>` (`'Cobro en línea'`). `funcionesDelGimnasio(tx: ClienteTx): Promise<FuncionPlan[]>` y `exigirFuncion(tx: ClienteTx, funcion: FuncionPlan): Promise<void>`: lanza 403 con código `FUNCION_NO_INCLUIDA` y el mensaje "Esta función es parte del plan Pro.". `esquemaPlanComercial` gana `funciones: FuncionPlan[]`.

- [ ] **Step 1: Escribir los tests.** Shared: `esFuncionPlan('cobro_en_linea') === true` y `esFuncionPlan('otra') === false`. Integración:
  - `funciones_del_gimnasio() devuelve las del plan de su suscripción`
  - `un gimnasio sin suscripción no tiene funciones`
  - `el superadmin marca y desmarca cobro_en_linea en un plan y queda auditado`
  - `la base rechaza una función desconocida (CHECK)`
  - `exigirFuncion responde 403 FUNCION_NO_INCLUIDA en un plan sin la función`
  - `un gimnasio solo ve sus funciones, no las de otro`
- [ ] **Step 2: Correrlos y ver que fallan.** `pnpm --filter @corexa/shared test -- funciones` y `pnpm --filter @corexa/api test:integracion -- funciones-plan`: FAIL.
- [ ] **Step 3: Migración.**
  - `ALTER TABLE planes_comerciales ADD COLUMN funciones text[] NOT NULL DEFAULT '{}'` con `CHECK (funciones <@ ARRAY['cobro_en_linea']::text[])`.
  - Función `funciones_del_gimnasio() RETURNS text[]`, `SECURITY DEFINER`, `search_path = pg_catalog, public`: el arreglo del plan de la suscripción de `app_gimnasio_id()`, o `'{}'` si no tiene. `REVOKE` a PUBLIC y `GRANT EXECUTE` a `corexa_aplicacion`.
  - `GRANT UPDATE (funciones)` a la aplicación, igual que las otras columnas editables del plan comercial.
  - Implementar `funciones.ts` con `$queryRaw` sobre esa función. Las rutas de crear y editar plan reciben y auditan `funciones` (antes y después).
- [ ] **Step 4: Panel.** En el formulario del plan comercial, la casilla "Cobro en línea (plan Pro)". En la lista, la etiqueta "Pro" si el plan tiene alguna función.
- [ ] **Step 5: Verificar.** Repetir el Step 2 y correr `pnpm --filter @corexa/api db:drift`: PASS, sin diferencias.
- [ ] **Step 6: Commit** (con OK): `feat: funciones extra por plan comercial (cobro en línea para el plan Pro)`.

### Task 2: Configuración y cifrado

**Files:**
- Modify: `apps/api/src/config/env.ts`, `.env.example`, `apps/api/tests/apoyo/config.ts`
- Create: `apps/api/src/lib/cifrado.ts`
- Test: `apps/api/tests/unit/config.test.ts` (agregar), `apps/api/tests/unit/cifrado.test.ts`

**Interfaces:**
- Produces: `Config.PAGOS_MODO: 'apagado' | 'fake' | 'real'`, `Config.MP_CLIENT_ID?`, `MP_CLIENT_SECRET?`, `MP_CLAVE_CIFRADO?`, `MP_WEBHOOK_SECRET?`. `cifrar(texto: string, claveBase64: string): string` y `descifrar(cifrado: string, claveBase64: string): string`, con AES-256-GCM, IV aleatorio de 12 bytes y formato `v1.<iv>.<tag>.<datos>` en base64url.

- [ ] **Step 1: Tests de configuración.**
  - `PAGOS_MODO es fake por defecto y apagado en producción`
  - `PAGOS_MODO=real exige MP_CLIENT_ID, MP_CLIENT_SECRET y MP_CLAVE_CIFRADO`
  - `PAGOS_MODO=real se rechaza con NODE_ENV=test`
  - `MP_CLAVE_CIFRADO debe decodificar a 32 bytes`

  Tests de cifrado:
  - `descifrar(cifrar(x)) === x`
  - `dos cifrados del mismo texto son distintos`
  - `con un byte alterado, descifrar lanza`
  - `con otra clave, descifrar lanza`
- [ ] **Step 2: Correrlos y ver que fallan.** `pnpm --filter @corexa/api test -- config cifrado`: FAIL.
- [ ] **Step 3: Implementar.** Agregar `PAGOS_MODO` a `VARIABLES_REALES` y `validarModosReales`, y las variables MP a `VARIABLES_OPCIONALES`. En `advertenciasDeMensajeria` no va nada nuevo.
- [ ] **Step 4: Verificar.** Mismo comando: PASS.
- [ ] **Step 5: Commit** (con OK): `feat: configuración del cobro en línea y cifrado de credenciales`.

### Task 3: Proveedor de pagos (Mercado Pago y simulado)

**Files:**
- Create: `apps/api/src/modules/cobro-en-linea/proveedor.ts` (interfaz y tipos), `mercado-pago.ts`, `fake.ts`, `fabrica.ts`
- Test: `apps/api/tests/unit/mercado-pago.test.ts`, `apps/api/tests/apoyo/pagos-fake.ts`

**Interfaces:**
- Produces:

```ts
export interface TokensCuenta { accessToken: string; refreshToken: string; expiraEn: Date; vendedorId: string }
export type EstadoPagoProveedor = 'aprobado' | 'pendiente' | 'rechazado' | 'devuelto' | 'contracargo' | 'otro';
export interface PagoProveedor { id: string; estado: EstadoPagoProveedor; monto: number; moneda: string; referencia: string | null; vendedorId: string }
export interface DatosPreferencia { referencia: string; titulo: string; monto: number; expiraEn: Date; urlAviso: string; urlVuelta: string }
export interface ProveedorPagos {
  urlAutorizacion(state: string, urlRetorno: string): string;
  canjearCodigo(code: string, urlRetorno: string): Promise<TokensCuenta>;
  renovar(refreshToken: string): Promise<TokensCuenta>;
  crearPreferencia(token: string, datos: DatosPreferencia): Promise<{ preferenciaId: string; urlPago: string }>;
  consultarPago(token: string, pagoId: string): Promise<PagoProveedor | null>;
  buscarPorReferencia(token: string, referencia: string): Promise<PagoProveedor[]>;
}
export class ErrorProveedorPagos extends Error { constructor(readonly transitorio: boolean) }
export function crearProveedorPagos(config: Config): ProveedorPagos | null; // null con 'apagado'
```

  `ProveedorPagosFake` (en `fake.ts`) guarda en memoria las preferencias creadas y permite `aprobar(referencia, cambios?)`, `devolver(pagoId)` y `fallarProximo(transitorio)` desde los tests.

- [ ] **Step 1: Tests unitarios de `mercado-pago.ts`**, con `fetch` simulado:
  - `crearPreferencia manda CLP, la referencia, binary_mode, la expiración, excluye ticket y atm, y no manda datos personales`
  - `consultarPago traduce approved/refunded/charged_back/rejected a los estados propios`
  - `consultarPago devuelve null con 404`
  - `un 429 o 5xx lanza ErrorProveedorPagos transitorio; un 4xx, no transitorio`
  - `el error no incluye el token ni la respuesta cruda`
  - `canjearCodigo y renovar leen access_token, refresh_token, expires_in y user_id`
  - `urlAutorizacion incluye client_id, state y redirect_uri codificados`
- [ ] **Step 2: Correrlos y ver que fallan.** `pnpm --filter @corexa/api test -- mercado-pago`: FAIL.
- [ ] **Step 3: Implementar.** Usar `fetch` con plazo (`AbortSignal.timeout`, 10 s), como `publicarJson` en `mensajeria/canal.ts`, más un GET equivalente. Los campos se nombran según lo confirmado antes de esta tarea. Estados sin traducción conocida: `otro`.
- [ ] **Step 4: Verificar.** Mismo comando: PASS.
- [ ] **Step 5: Commit** (con OK): `feat: proveedor de pagos Mercado Pago y simulado`.

### Task 4: Tablas del cobro en línea

**Files:**
- Create: `apps/api/prisma/migrations/20261218000100_cobro_en_linea/migration.sql`
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/lib/db/sin-contexto.ts`, `apps/api/prisma/seed/sembrar.ts`
- Modify: `apps/api/tests/integracion/seguridad/invariantes.test.ts`, `apps/api/tests/apoyo/fabricas.ts`
- Test: `apps/api/tests/integracion/seguridad/cobro-en-linea-aislamiento.test.ts`

**Interfaces:**
- Produces, en Prisma: `CuentaCobro`, `EnlacePago`, `CobroEnLinea`.
  - `cuentas_cobro`: `gimnasio_id` único, `codigo_aviso char(22)` único, `vendedor_id`, `access_token_cifrado`, `refresh_token_cifrado`, `token_expira_en`, `encendido bool default false`, `conectada_por`, `conectada_en`, `desconectada_en`, `state_hash` y `state_expira_en` (la conexión en curso, ver la Tarea 6). La fila se crea al pedir la conexión, con los tokens nulos, y al desconectar los tokens vuelven a quedar nulos. CHECK: `encendido` exige los tokens.
  - `enlaces_pago`: `socio_id`, `codigo char(22)` único, `creado_por` nulo, `revocado_en`. Índice único parcial: un enlace activo por socio.
  - `cobros_en_linea`: `membresia_id`, `enlace_id`, `monto`, `periodos`, `vencimiento_base date`, `plan_id`, `estado`, `motivo varchar(200)`, `preferencia_id`, `proveedor_pago_id`, `pago_id`, `expira_en`, `resuelto_por`, `resuelto_en`, `nota varchar(300)`.
    - CHECK de `estado` en `creado`, `aplicado`, `rechazado`, `vencido`, `por_revisar`, `resuelto`.
    - Único `(gimnasio_id, proveedor_pago_id)`. Llaves compuestas con `gimnasio_id`.
  - `pagos.registrado_por` pasa a admitir nulo, con `CHECK (registrado_por IS NOT NULL OR medio = 'link')`.
- Produces, en `sin-contexto.ts`: `buscarEnlacePorCodigo(prisma, codigo): Promise<{ enlaceId: string; gimnasioId: string; socioId: string; gimnasio: string } | null>` (activo y gimnasio activo) y `buscarCuentaPorCodigoAviso(prisma, codigo): Promise<{ gimnasioId: string } | null>`, cada una sobre su función `SECURITY DEFINER`.
- Produces, en `fabricas.ts`: `crearCuentaCobro(prisma, gimnasioId, opciones?)`, `crearEnlacePago(prisma, gimnasioId, socioId)`.

- [ ] **Step 1: Tests de aislamiento**, con el patrón de `asistencia-aislamiento.test.ts`:
  - `el gimnasio A no lista, ve ni modifica cuentas, enlaces ni cobros de B`
  - `sin contexto no se ve nada`
  - `la aplicación no puede borrar filas de las tres tablas`
  - `buscarEnlacePorCodigo no devuelve un enlace revocado ni de un gimnasio inactivo`
  - `la base rechaza un pago sin registrado_por con medio efectivo`

  Agregar las tres tablas a `invariantes.test.ts`.
- [ ] **Step 2: Correrlos y ver que fallan.** `pnpm --filter @corexa/api test:integracion -- cobro-en-linea-aislamiento invariantes`: FAIL.
- [ ] **Step 3: Migración**, con el patrón de `20261201000000_cartel_asistencia`. Códigos con `generar_codigo_acceso()`. Permisos (GRANT) solo para las columnas que se actualizan. Sumar las tablas a `eliminar_gimnasio_vacio()` y a `borrarSeedAnterior`.
- [ ] **Step 4: Verificar.** Mismo comando y `db:drift`: PASS. Después correr la integración completa para confirmar que nada se rompió con `registrado_por` nulo.
- [ ] **Step 5: Commit** (con OK): `feat: tablas del cobro en línea con RLS`.

### Task 5: Pagos sin persona que los registre

**Files:**
- Modify: `apps/api/src/modules/pagos/servicio.ts`, `packages/shared/src/esquemas/pagos.ts`, `apps/admin/src/components/pagos/historial-pagos.tsx`, `apps/admin/src/components/pagos/dialogo-anular-pago.tsx`, `apps/api/src/modules/exportaciones/libro.ts`
- Test: `apps/api/tests/integracion/gestion/pagos.test.ts` (agregar)

**Interfaces:**
- Consumes: la Tarea 4 (`registrado_por` nulo).
- Produces: `registrarPago(tx, p: { socioId; usuarioId: string | null; gimnasioId; datos })`. Con `usuarioId === null` exige `datos.medio === 'link'`; si no, lanza `TypeError`, porque es un error de programación. `Pago.registradoPor` pasa a `{ id; nombre } | null`.

- [ ] **Step 1: Tests.**
  - `registrarPago con usuarioId null y medio link mueve el vencimiento, deja el aviso pago_recibido y audita con usuarioId null`
  - `el historial muestra registradoPor null`
  - `el Excel de pagos dice "Pago en línea"`
- [ ] **Step 2: Correrlos y ver que fallan.** `pnpm --filter @corexa/api test:integracion -- pagos exportaciones`: FAIL.
- [ ] **Step 3: Implementar.** En el historial, si no hay quien registró: "Pago en línea · Mercado Pago". El diálogo de anular un pago con medio `link` y sin `registradoPor` muestra el aviso: "Anular este pago no devuelve la plata al socio. La devolución se hace en Mercado Pago."
- [ ] **Step 4: Verificar.** Mismo comando, más typecheck del panel: PASS.
- [ ] **Step 5: Commit** (con OK): `feat: pagos registrados en línea, sin usuario`.

### Task 6: Conectar la cuenta de Mercado Pago

**Files:**
- Create: `apps/api/src/modules/cobro-en-linea/cuenta.ts` (servicio), `rutas-cuenta.ts`; `packages/shared/src/esquemas/cobro-en-linea.ts`
- Modify: `apps/api/src/app.ts`, `packages/shared/src/permisos.ts`, `packages/shared/src/auditoria.ts`
- Create: `apps/admin/src/components/cobro-en-linea/tarjeta-configuracion.tsx`, `apps/admin/src/app/(panel)/configuracion/cobro-en-linea/conectado/page.tsx`
- Modify: `apps/admin/src/app/(panel)/configuracion/page.tsx`
- Test: `apps/api/tests/integracion/gestion/cobro-cuenta.test.ts`

**Interfaces:**
- Consumes: Tareas 1 a 4.
- Produces:
  - Permiso `'cobro_en_linea.configurar': ['admin']`. Además, la ruta rechaza al usuario de soporte (`esSoporte`).
  - Rutas bajo `/v1/cobro-en-linea`:
    - `GET /estado` → `{ disponible: boolean; conectada: boolean; encendido: boolean; conectadaEn: string | null }`
    - `POST /conexion` → `{ url }`
    - `POST /conexion/vuelta` con `{ code, state }`
    - `PUT /encendido` con `{ encendido }`
    - `DELETE /conexion`
  - `tokenVigente(tx: ClienteTx, proveedor: ProveedorPagos, clave: string): Promise<{ token: string; vendedorId: string } | null>`: renueva si vence en menos de 7 días. Si la renovación falla en forma no transitoria, apaga el cobro y audita `cobro_en_linea.renovacion_fallida`.
  - Acciones de auditoría: `cobro_en_linea.conectar`, `cobro_en_linea.desconectar`, `cobro_en_linea.encender`, `cobro_en_linea.apagar`, `cobro_en_linea.renovacion_fallida`.

- [ ] **Step 1: Tests**, con `ProveedorPagosFake`:
  - `sin cobro_en_linea en el plan, todas las rutas salvo GET /estado responden 403 FUNCION_NO_INCLUIDA`
  - `staff, entrenador y soporte reciben 403`
  - `el state es de un solo uso, vence a los 10 minutos y está atado al gimnasio y al usuario; otro gimnasio no puede usarlo`
  - `la vuelta guarda los tokens cifrados (en la base no aparece el token en claro) y nunca los devuelve`
  - `no se puede encender sin cuenta conectada`
  - `desconectar borra los tokens y apaga el cobro`
  - `tokenVigente renueva cerca del vencimiento y guarda el refresh nuevo`
  - `una renovación rechazada apaga el cobro y audita`
- [ ] **Step 2: Correrlos y ver que fallan.** `pnpm --filter @corexa/api test:integracion -- cobro-cuenta`: FAIL.
- [ ] **Step 3: Implementar.** El `state` es un HMAC (con `JWT_ACCESS_SECRET`) de `{ gimnasioId, usuarioId, expira, nonce }`. El hash del nonce va en `cuentas_cobro.state_hash`, con `state_expira_en`, y se borra al usarse. La URL de vuelta es `${APP_URL}/configuracion/cobro-en-linea/conectado`.
- [ ] **Step 4: Panel.**
  - En Configuración, una tarjeta "Cobro en línea":
    - Sin la función: "Disponible en el plan Pro."
    - Con la función: el botón "Conectar con Mercado Pago" o el estado conectado con el interruptor (apagado por defecto) y "Desconectar" con confirmación.
  - La página `conectado` envía `code` y `state` y vuelve a Configuración con un aviso.
- [ ] **Step 5: Verificar.** Mismo comando y typecheck del panel: PASS.
- [ ] **Step 6: Commit** (con OK): `feat: conectar la cuenta de Mercado Pago del gimnasio`.

### Task 7: Enlace de pago del socio

**Files:**
- Create: `apps/api/src/modules/cobro-en-linea/enlaces.ts`, `rutas-enlaces.ts`
- Modify: `apps/api/src/modules/socios/eliminar-datos.ts`, `apps/api/src/app.ts`
- Create: `apps/admin/src/components/socios/enlace-pago.tsx`; Modify: `apps/admin/src/app/(panel)/socios/[id]/page.tsx`
- Test: `apps/api/tests/integracion/gestion/cobro-enlaces.test.ts`

**Interfaces:**
- Produces:
  - `enlaceDeSocio(tx, p: { gimnasioId; socioId; usuarioId: string | null }): Promise<{ codigo: string }>`: devuelve el activo o crea uno.
  - `regenerarEnlace(tx, p): Promise<{ codigo: string }>`: revoca el anterior.
  - `urlDePago(config: Config, codigo: string): string` → `${APP_URL}/pagar/${codigo}`.
  - Rutas `GET /v1/socios/:id/enlace-pago` y `POST /v1/socios/:id/enlace-pago/regenerar`, con permiso `pagos.registrar` y `exigirFuncion('cobro_en_linea')`.

- [ ] **Step 1: Tests.**
  - `pedir el enlace dos veces devuelve el mismo código`
  - `regenerar revoca el anterior y crea otro`
  - `sin la función del plan responde 403`
  - `un socio de otro gimnasio responde 404`
  - `eliminar los datos de un socio revoca su enlace`
- [ ] **Step 2: Correrlos y ver que fallan.** `pnpm --filter @corexa/api test:integracion -- cobro-enlaces`: FAIL.
- [ ] **Step 3: Implementar.** En la ficha, solo con la función del plan y el cobro encendido: "Copiar enlace de pago" y "Generar enlace nuevo" (con confirmación: "El enlace anterior dejará de funcionar").
- [ ] **Step 4: Verificar.** Mismo comando: PASS.
- [ ] **Step 5: Commit** (con OK): `feat: enlace de pago por socio`.

### Task 8: Página del socio y salida a Mercado Pago

**Files:**
- Create: `apps/api/src/modules/cobro-en-linea/cobros.ts`, `rutas-publicas.ts`
- Create: `apps/admin/src/app/pagar/[codigo]/page.tsx`, `apps/admin/src/components/cobro-en-linea/resumen-deuda.tsx`
- Modify: `apps/api/src/app.ts`, `packages/shared/src/esquemas/cobro-en-linea.ts`
- Test: `apps/api/tests/integracion/gestion/cobro-pagina.test.ts`

**Interfaces:**
- Consumes: `deudaDeFila` (`pagos/deuda.ts`), `buscarEnlacePorCodigo`, `tokenVigente`, `ProveedorPagos.crearPreferencia`.
- Produces:
  - `GET /v1/pagar/:codigo` → `EstadoPagina`:
    - `{ tipo: 'puede_pagar'; nombre; gimnasio; periodosMaximo; precioPorPeriodo; etiqueta }`
    - `{ tipo: 'al_dia'; nombre; gimnasio; vencimiento }`
    - `{ tipo: 'recepcion'; gimnasio }` (congelado, inactivo o sin plan)
    - `{ tipo: 'no_disponible' }` (código inválido o revocado, sin la función del plan, cobro apagado o cuenta desconectada)
  - `POST /v1/pagar/:codigo/cobros` con `{ periodos }` → `{ urlPago }`
  - `crearCobro(tx, p: { gimnasioId; enlaceId; socioId; periodos; ahora: Date }): Promise<CobroCreado>`: guarda `vencimiento_base`, `plan_id`, `monto = periodos * precioPorPeriodo` y `expira_en = ahora + 1 h`. Si hay un cobro `creado` vigente con los mismos periodos y monto, lo reutiliza.
  - Datos de la preferencia: título `Mensualidad <gimnasio>`, `referencia = cobro.id`, `urlAviso = <API>/v1/cobro-en-linea/avisos/<codigo_aviso>`, `urlVuelta = ${APP_URL}/pagar/<codigo>/resultado`.

- [ ] **Step 1: Tests.**
  - `al día responde al_dia y rechaza crear un cobro (409)`
  - `un socio que debe 3 meses puede pagar de 1 a 3; 4 responde 400`
  - `un moroso con precio especial ve y paga el precio del plan`
  - `congelado, inactivo o sin plan responde recepcion`
  - `código revocado, plan Básico, cobro apagado o cuenta desconectada responde no_disponible, con el mismo formato que un código inexistente`
  - `el monto lo calcula el servidor: un campo monto en el cuerpo se rechaza (strictObject)`
  - `dos POST seguidos con los mismos periodos reutilizan el cobro`
  - `la preferencia no lleva nombre, RUT, correo ni teléfono`
  - `la respuesta solo trae el nombre de pila`
  - `límite por IP: más de 30 POST en 15 minutos responde 429`
- [ ] **Step 2: Correrlos y ver que fallan.** `pnpm --filter @corexa/api test:integracion -- cobro-pagina`: FAIL.
- [ ] **Step 3: Implementar las rutas públicas**, con el patrón de `asistencia/rutas-cartel.ts`: `publica: true`, `verificarOrigen`, límite por IP y contexto `{ gimnasioId, usuarioId: USUARIO_SISTEMA }`. `contextoDeSistema` se exporta desde `recordatorios/generar.ts`.
- [ ] **Step 4: Página `/pagar/[codigo]`**, sin sesión y con `pagina-publica.tsx`, siguiendo la tabla de la §5 del diseño. La página `resultado` se hace en la Tarea 9, junto con la ruta que consulta.
- [ ] **Step 5: Verificar.** Mismo comando y typecheck del panel: PASS.
- [ ] **Step 6: Commit** (con OK): `feat: página de pago del socio y cobro en Mercado Pago`.

### Task 9: Confirmar y aplicar el pago

**Files:**
- Create: `apps/api/src/modules/cobro-en-linea/confirmar.ts`, `rutas-avisos.ts`, `firma.ts`
- Modify: `apps/api/src/modules/cobro-en-linea/rutas-publicas.ts` (revisar a la vuelta), `apps/api/src/modules/recordatorios/ejecutar.ts`, `apps/api/src/jobs/recordatorios.ts`
- Test: `apps/api/tests/integracion/gestion/cobro-confirmar.test.ts`, `apps/api/tests/unit/firma-mercado-pago.test.ts`

**Interfaces:**
- Consumes: `registrarPago` (Tarea 5), `ProveedorPagos.consultarPago` y `buscarPorReferencia`, `tokenVigente`.
- Produces:
  - `confirmarCobro(deps: { prisma; proveedor; config; ahora: Date }, p: { gimnasioId; cobroId; pagoProveedorId?: string }): Promise<'aplicado' | 'por_revisar' | 'rechazado' | 'vencido' | 'sin_cambios'>`
  - `confirmarPorAviso(deps, p: { codigoAviso; pagoProveedorId }): Promise<void>`: obtiene el cobro desde `referencia` del pago consultado y verifica que sea del gimnasio dueño del `codigoAviso`.
  - `revisarCobrosPendientes(deps, gimnasioId): Promise<number>`: cobros `creado` de las últimas 48 h.
  - `verificarFirma(p: { cabeceraFirma; requestId; dataId; secreto }): boolean`: manifiesto `id:<dataId>;request-id:<requestId>;ts:<ts>;`, HMAC-SHA256 en hex y comparación con `timingSafeEqual`. El `dataId` alfanumérico va en minúsculas.
  - Ruta `POST /v1/cobro-en-linea/avisos/:codigoAviso`, pública y sin `verificarOrigen`.

**Reglas de `confirmarCobro`** (en una transacción con contexto de sistema; `registrarPago` ya bloquea la membresía):

1. Si el cobro no está `creado` (o `aplicado`, para ver devoluciones): `sin_cambios`.
2. Consultar el pago. Si no se dio un id, buscar por referencia y tomar el aprobado. Sin pago y pasado `expira_en` + 2 h: `vencido`. Rechazado: `rechazado`.
3. Aprobado: exigir `moneda === 'CLP'`, `monto === cobro.monto`, `referencia === cobro.id` y `vendedorId === cuenta.vendedorId`. Si algo no coincide: `por_revisar`, con el motivo de la tabla de abajo.
4. Si `proveedor_pago_id` ya está en otro cobro del gimnasio: `sin_cambios`.
5. Si el vencimiento o el plan de la membresía ya no son `vencimiento_base` y `plan_id`, o la membresía está congelada o terminada: `por_revisar` con "ya cambió el vencimiento".
6. Si no, `registrarPago`:
   - `usuarioId: null`, `medio: 'link'`, `referencia: 'MP ' + id`, `fechaPago: hoyEnChile(ahora)`
   - `periodos`, `vencimientoEsperado` (calculado con `calcularNuevoVencimiento` desde `vencimiento_base`), `planEsperadoId`, `claveEnvio` derivada del id del cobro, `confirmarPagoRepetido: true`
   - Guardar `pago_id` y `proveedor_pago_id`, y pasar a `aplicado`. Si `registrarPago` lanza un conflicto: `por_revisar` con su mensaje.
7. Cobro `aplicado` cuyo pago ahora está `devuelto` o `contracargo`: `por_revisar` con "devolución en Mercado Pago" o "contracargo".
8. La función del plan **no** se exige al confirmar: la plata ya llegó.

| Situación | Motivo guardado |
| --- | --- |
| Otro monto | `monto distinto` |
| Otra moneda | `moneda distinta` |
| Otro vendedor | `otra cuenta` |
| Cambió el vencimiento o el plan, o la membresía está congelada o terminada | `ya cambió el vencimiento` |
| Devolución | `devolución en Mercado Pago` |
| Contracargo | `contracargo` |

- [ ] **Step 1: Tests de integración**, con `ProveedorPagosFake`:
  - `un pago aprobado se aplica: mueve el vencimiento, queda medio link sin registrado_por y deja el aviso pago_recibido`
  - `el mismo aviso dos veces aplica una sola vez`
  - `aviso y revisión simultáneos (Promise.all) aplican una sola vez`
  - `pago en recepción entre medio deja el cobro por_revisar con "ya cambió el vencimiento" y no crea otro pago`
  - `monto distinto, moneda distinta u otro vendedor quedan por_revisar sin pago`
  - `un aviso con el codigoAviso de A y un pago cuya referencia es un cobro de B no aplica nada`
  - `un plan rebajado a Básico con un cobro aprobado igual se aplica`
  - `un moroso con precio especial: se aplica y pierde el especial (auditado)`
  - `rechazado queda rechazado; sin pago tras expira_en + 2 h queda vencido`
  - `devolución de un cobro aplicado lo deja por_revisar y no anula el pago`
  - `con MP_WEBHOOK_SECRET y firma inválida, el aviso responde 401; sin cabecera de firma se procesa igual, porque siempre se consulta a Mercado Pago`
  - `un error transitorio del proveedor responde 503 (Mercado Pago reintenta) y no cambia el cobro`
  - `la tarea programada revisa los cobros creado de las últimas 48 h, también fuera de la ventana de envío`

  Unitario de `verificarFirma` con un vector calculado a mano.
- [ ] **Step 2: Correrlos y ver que fallan.** `pnpm --filter @corexa/api test:integracion -- cobro-confirmar` y `pnpm --filter @corexa/api test -- firma-mercado-pago`: FAIL.
- [ ] **Step 3: Implementar.**
  - Ruta pública `POST /v1/pagar/:codigo/cobros/:cobroId/revisar` (el cobro tiene que ser de ese enlace), con el mismo límite por IP que la Tarea 8. Responde `{ estado: 'aplicado' | 'confirmando' | 'rechazado' }`.
  - Página `apps/admin/src/app/pagar/[codigo]/resultado/page.tsx`: toma `external_reference` de la URL, llama a esa ruta y muestra "Pago recibido", "Estamos confirmando tu pago" (vuelve a consultar cada 5 s, hasta 1 minuto) o "No se pudo cobrar".
  - La revisión de cobros corre en `ejecutarRecordatorios` **antes** del control de la ventana horaria, en serie por gimnasio, y suma `cobrosRevisados` al resumen. El job recibe el proveedor desde `crearProveedorPagos(config)`. Con `apagado`, se omite.
- [ ] **Step 4: Verificar.** Mismos comandos más `job-recordatorios`: PASS.
- [ ] **Step 5: Commit** (con OK): `feat: confirmar y aplicar pagos en línea`.

### Task 10: Cobros por revisar

**Files:**
- Create: `apps/api/src/modules/cobro-en-linea/rutas-revision.ts`
- Create: `apps/admin/src/app/(panel)/cobros-en-linea/page.tsx`, `apps/admin/src/lib/usar-total-cobros.ts`
- Modify: `apps/admin/src/lib/navegacion.ts`, `apps/admin/src/components/menu-lateral.tsx`, `packages/shared/src/permisos.ts`
- Test: `apps/api/tests/integracion/gestion/cobro-revision.test.ts`

**Interfaces:**
- Produces:
  - Permiso `'cobro_en_linea.revisar': ['admin', 'staff']`.
  - `GET /v1/cobro-en-linea/cobros?estado=` (por defecto los `por_revisar` y los de los últimos 30 días)
  - `GET /v1/cobro-en-linea/cobros/total-por-revisar` → `{ total }`
  - `POST /v1/cobro-en-linea/cobros/:id/revisar`: vuelve a consultar a Mercado Pago.
  - `POST /v1/cobro-en-linea/cobros/:id/resolver` con `{ nota }` (10 a 300 caracteres): `por_revisar` → `resuelto`, auditado `cobro_en_linea.resolver`.

- [ ] **Step 1: Tests.**
  - `staff ve y resuelve; el entrenador recibe 403`
  - `resolver exige nota y solo vale desde por_revisar`
  - `el total cuenta solo los por_revisar del gimnasio`
  - `la lista no trae ids ni tokens de Mercado Pago, más allá del número de operación`
- [ ] **Step 2: Correrlos y ver que fallan.** `pnpm --filter @corexa/api test:integracion -- cobro-revision`: FAIL.
- [ ] **Step 3: Implementar.**
  - Página "Cobros en línea": lista con socio, monto, fecha, estado y motivo en palabras simples, más los botones "Revisar ahora" y "Marcar como resuelto".
  - La ayuda del motivo "ya cambió el vencimiento" dice: "El socio pagó en línea después de que su plan cambió o se pagó en recepción. Devuelve el dinero en Mercado Pago o registra el pago a mano, y marca como resuelto."
  - El menú muestra un contador, que se consulta cada 60 s, solo con la función del plan.
- [ ] **Step 4: Verificar.** Mismo comando y typecheck del panel: PASS.
- [ ] **Step 5: Commit** (con OK): `feat: lista de cobros en línea por revisar`.

### Task 11: Botón "Pagar" en los avisos y enlace en WhatsApp

**Files:**
- Modify: `apps/api/src/modules/mensajeria/canal.ts` (`MensajeSaliente.urlPago?: string`), `plantillas-correo.ts`, `resend.ts` (pasar `urlPago`), `apps/api/src/modules/recordatorios/enviar.ts`
- Modify: `apps/admin/src/components/boton-whatsapp.tsx` y su uso en la ficha, `packages/shared/src/whatsapp.ts`
- Test: `apps/api/tests/unit/aviso-correo.test.ts` (agregar), `apps/api/tests/integracion/gestion/job-recordatorios.test.ts` (agregar), `packages/shared/src/whatsapp.test.ts` (agregar)

**Interfaces:**
- Consumes: `enlaceDeSocio`, `urlDePago`, `funcionesDelGimnasio`.
- Produces:
  - `htmlDePlantilla(nombre, variables, gimnasio?, urlPago?)`: con `urlPago`, los avisos `aviso_vencimiento`, `plan_vencido` y `recordatorio_moroso` agregan `boton('Pagar en línea', urlPago)` después de la fecha. `pago_recibido` nunca lo lleva.
  - El texto de WhatsApp manual gana una línea opcional `Puedes pagar aquí: <url>`.

- [ ] **Step 1: Tests.**
  - `el correo de aviso con urlPago trae el botón y sin urlPago es idéntico al de hoy`
  - `pago_recibido nunca lleva botón`
  - `el job agrega urlPago solo si el gimnasio tiene la función, el cobro encendido y la cuenta conectada`
  - `WhatsApp por Meta (plantillas aprobadas) no cambia sus variables`
  - `el texto manual de WhatsApp incluye el enlace cuando se entrega`
- [ ] **Step 2: Correrlos y ver que fallan.** `pnpm --filter @corexa/api test -- aviso-correo`, `pnpm --filter @corexa/shared test -- whatsapp` y `pnpm --filter @corexa/api test:integracion -- job-recordatorios`: FAIL.
- [ ] **Step 3: Implementar.** En `prepararVariables`, para los avisos de cobranza, se obtiene el enlace con `enlaceDeSocio(..., usuarioId: null)` si corresponde. El enlace se crea dentro de la misma transacción de la toma.
- [ ] **Step 4: Verificar.** Mismos comandos: PASS.
- [ ] **Step 5: Commit** (con OK): `feat: botón de pago en los avisos y enlace en WhatsApp manual`.

### Task 12: Prueba completa, documentación y salida

**Files:**
- Create: `apps/admin/e2e/pago-en-linea.spec.ts`
- Modify: `README.md` (sección "Cobro en línea": crear la aplicación en Mercado Pago, URLs de vuelta y de avisos, variables, cómo probar con cuentas de prueba, cómo apagar), `render.yaml` (variables `PAGOS_MODO` y `MP_*` con `sync: false`; `PAGOS_MODO=apagado` hasta la prueba real), `CLAUDE.md` (solo "Estado del proyecto"), `docs/superpowers/specs/2026-12-13-pago-en-linea-design.md` (§8 respondida)
- Modify (solo con OK del usuario y tras revisión legal): `apps/admin/src/legal/*` y `VERSION_TERMINOS` (nombrar a Mercado Pago como medio de pago del gimnasio)

- [ ] **Step 1: E2E en modo `fake`**, en escritorio y celular:
  1. El superadmin marca "Cobro en línea" en un plan.
  2. El administrador conecta (simulado) y enciende.
  3. Copia el enlace desde la ficha.
  4. El socio abre `/pagar/<código>`, elige 2 meses y sale a la URL simulada.
  5. El test aprueba el pago en el proveedor simulado.
  6. `resultado` muestra "Pago recibido".
  7. La ficha muestra el nuevo vencimiento y el historial dice "Pago en línea".

  Y un segundo caso: el pago en recepción entre medio deja el cobro en "Cobros en línea" como por revisar.
- [ ] **Step 2: Correrlo.** `pnpm --filter @corexa/admin test:e2e -- pago-en-linea`: PASS dos veces seguidas.
- [ ] **Step 3: Verificación completa.** Lint, typecheck, build, tests unitarios e integración completos, E2E completo y `db:drift`: todo en verde. Informar lo que no se pudo correr.
- [ ] **Step 4: Documentar.** README, `render.yaml`, Estado del proyecto. Proponer el texto de los términos sin subir `VERSION_TERMINOS` hasta la revisión legal.
- [ ] **Step 5: Commit** (con OK): `docs: cobro en línea (README, Render y estado del proyecto)`.
- [ ] **Step 6: Antes de abrirlo a socios (lo hace el usuario, guiado):**
  1. Crear la aplicación de Mercado Pago a nombre de la SpA.
  2. Cargar las variables en Render.
  3. Probar con cuentas de prueba.
  4. Hacer un pago real pequeño desde la cuenta de un gimnasio de prueba y devolverlo.
  5. Recién ahí, `PAGOS_MODO=real` y encender en el gimnasio Pro.
