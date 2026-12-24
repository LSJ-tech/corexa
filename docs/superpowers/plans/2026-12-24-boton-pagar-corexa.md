# Botón para pagar COREXA: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** el administrador de un gimnasio paga su mensualidad de COREXA con un botón de Mercado Pago, y el pago queda registrado sin confirmación manual.

**Architecture:** módulo nuevo `apps/api/src/modules/pago-corexa/`, separado del cobro a socios pero con su misma forma: se guarda el cobro, se crea la preferencia fuera de toda transacción y se confirma consultando a Mercado Pago (al volver, por aviso o en la tarea horaria). Aplica con `registrarPagoSuscripcion`, dentro de un contexto propio de la base (`app.corexa`).

**Tech Stack:** el del repositorio (Fastify, Prisma 7, PostgreSQL con RLS, Zod, Next.js, Vitest, Playwright). Sin dependencias nuevas.

**Spec:** `docs/superpowers/specs/2026-12-24-boton-pagar-corexa-design.md`

## Global Constraints

- Interruptor de la plataforma **apagado por defecto**. No se enciende en producción hasta cumplir §7 de la especificación.
- Un mes por vez. Monto y vigencia salen de `cobroDeUnMes`; la API nunca recibe un monto.
- Nunca llamar a Mercado Pago dentro de una transacción. Nunca devolver ni anular un pago solo.
- Solo `mercado-pago.ts` conoce los campos de Mercado Pago; el resto usa `ProveedorPagos`.
- Referencia en Mercado Pago: `corexa-<id del cobro>`, para no confundirla con el cobro de un socio.
- Tokens cifrados con `MP_CLAVE_CIFRADO`. Ni tokens, ni `vendedor_id`, ni preferencias en auditoría, registros o respuestas.
- Repositorio público: solo datos ficticios.
- Textos y nombres del dominio en español. Montos como `$39.990`.
- `pnpm test:integracion` borra `corexa_test`; Prisma exige el consentimiento del usuario.
- Commits según `CLAUDE.md` §2. Sin subir ni fusionar sin OK del usuario.

## Review Focus

1. **El administrador aprieta dos veces, o dos administradores pagan a la vez:** un solo cobro abierto; un segundo pago aprobado queda Por revisar y la vigencia avanza un mes (Task 3).
2. **El superadmin confirma una transferencia o cambia el precio mientras el gimnasio está pagando:** el pago queda Por revisar, no desaparece (Task 3).
3. **Se abre a las 23:50 y se aprueba después de medianoche:** cubre lo mismo que se mostró (Task 3).
4. **La tarjeta se rechaza y paga con otra en la misma ventana:** se registra (Task 3).
5. **El gimnasio se desactiva después de pagar y antes de confirmarse:** la tarea lo encuentra igual (Task 4).

## Estructura de archivos

| Archivo | Responsabilidad |
| --- | --- |
| `packages/shared/src/esquemas/pago-corexa.ts` | Esquemas Zod y textos compartidos |
| `apps/api/prisma/migrations/20261224000000_pago_corexa/migration.sql` | Tablas, contexto `app.corexa` y permisos |
| `apps/api/src/modules/pago-corexa/cuenta.ts` | Cuenta de la plataforma: conectar, token vigente, interruptor |
| `.../contexto.ts` | El único lugar que activa `app.corexa` |
| `.../cobros.ts` | Cuándo se puede pagar; crear o reutilizar un cobro |
| `.../confirmar.ts` | Consultar un pago y aplicarlo; revisión de la tarea |
| `.../rutas-gimnasio.ts`, `.../rutas-plataforma.ts`, `.../rutas-avisos.ts` | HTTP |
| `apps/admin/src/components/suscripcion/pagar-en-linea.tsx` | Botón y resultado |
| `apps/admin/src/components/plataforma/pagos-corexa.tsx` | Cuenta, interruptor y Por revisar |

---

### Task 1: Base de datos y permisos

**Files:**
- Create: la migración, `apps/api/src/modules/pago-corexa/contexto.ts`
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/lib/db/transaccion.ts`, `packages/shared/src/auditoria.ts`, `apps/api/src/modules/plataforma/pagos.ts`, `apps/api/tests/apoyo/fabricas.ts`
- Test: `apps/api/tests/integracion/seguridad/pago-corexa-aislamiento.test.ts`

**Interfaces — Produces:**

```ts
// transaccion.ts: ContextoBD acepta `corexa?: boolean`, que fija app.corexa = 'si' (vacío si no).
// pago-corexa/contexto.ts, con USUARIO_SISTEMA de recordatorios/generar.ts:
export function contextoDeCorexa(gimnasioId: string | null): ContextoBD;
// plataforma/pagos.ts: usuarioId pasa a `string | null`; null solo con `enLinea: true`.
registrarPagoSuscripcion(tx, { gimnasioId, usuarioId, datos, origen?, planAnterior?, enLinea?: boolean })
```

Auditoría: `PAGO_COREXA_CONECTAR`, `_DESCONECTAR`, `_ENCENDER`, `_APAGAR`, `_RESOLVER` (valores `pago_corexa.<verbo>`). El pago aplicado usa la acción existente `SUSCRIPCION_PAGO_REGISTRAR`, con `origen: 'pago_en_linea'`.

**Tablas:**

- `cuenta_corexa`: `id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1)`, `vendedor_id`, `access_token_cifrado`, `refresh_token_cifrado`, `token_expira_en`, `codigo_aviso` (22 caracteres), `encendido` (falso; CHECK: solo con cuenta conectada), `renovacion_fallida_en`, `conectada_por`, `conectada_en`, `state_hash`, `state_expira_en`, `actualizado_en`.
- `cobros_corexa`: `id`, `gimnasio_id`, `monto` (> 0), `fecha DATE` (día en que se abrió), `vigente_desde DATE NULL` (el `vigente_hasta` de ese momento), `cubre_hasta DATE`, `estado` (los de `ESTADOS_COBRO`, `creado` por defecto), `motivo`, `preferencia_id`, `url_pago`, `proveedor_pago_id` (única), `pago_id` (única, FK a `pagos_suscripcion`), `expira_en`, `creado_por`, `resuelto_por`, `resuelto_en`, `nota`, `creado_en`, `actualizado_en`. CHECK: `aplicado` exige `pago_id`; `resuelto` exige `resuelto_por` y `nota`. Índice por `(gimnasio_id, id)` y parcial por `estado IN ('creado','rechazado','por_revisar')`.
- `pagos_suscripcion`: `registrado_por` acepta nulo; columna `en_linea BOOLEAN NOT NULL DEFAULT false`; `CHECK (en_linea = (registrado_por IS NULL))`.

**Permisos:** `app_es_corexa()` igual que `app_es_superadmin()`, leyendo `app.corexa`.

| Tabla | Leer | Escribir |
| --- | --- | --- |
| `cuenta_corexa` | superadmin, corexa | superadmin, corexa |
| `cobros_corexa` | su gimnasio, superadmin, corexa | corexa o superadmin, con `gimnasio_id = app_gimnasio_id()` |
| `pagos_suscripcion` | igual que hoy | se agrega corexa **solo al alta**, con `en_linea` y su gimnasio |
| `suscripciones` | igual que hoy | se agrega corexa al cambio, con su gimnasio |

`eliminar_gimnasio_vacio()` responde `con_pagos` si hay filas en `cobros_corexa`.

- [ ] **Step 1: pruebas que fallan**, con el rol de la aplicación:
  - `un administrador lee sus cobros y no los de otro gimnasio`
  - `un administrador no puede crear ni cambiar cobros, pagos_suscripcion ni suscripciones`
  - `un administrador no lee cuenta_corexa`
  - `el contexto corexa del gimnasio A no escribe en B`, en las tres tablas
  - `el contexto corexa no inserta un pago con en_linea = false ni anula pagos`
  - `un pago sin registrado_por y en_linea = false viola el CHECK`
  - `un gimnasio con un cobro no se elimina` → `con_pagos`
- [ ] **Step 2:** `pnpm --filter @corexa/api test:integracion pago-corexa-aislamiento` → FAIL.
- [ ] **Step 3:** crear migración, modelos, contexto y el cambio de firma de `registrarPagoSuscripcion`.
- [ ] **Step 4:** el mismo comando, `plataforma`, `solicitudes-plan` y `gimnasios-alta-baja` → PASS.
- [ ] **Step 5:** commit `feat: tablas y permisos para pagar COREXA en línea`.

### Task 2: Cuenta de la plataforma

**Files:** Create `cuenta.ts`, `rutas-plataforma.ts`, `packages/shared/src/esquemas/pago-corexa.ts`; Modify `apps/api/src/app.ts`, `apps/api/src/modules/cobro-en-linea/cuenta.ts`, `packages/shared/src/index.ts`; Test `apps/api/tests/integracion/gestion/pago-corexa-cuenta.test.ts`.

**Interfaces — Consumes:** `contextoDeCorexa`; `hashDeNonce`, `errorDeConexion`, `stateNoValido`, `servicioNoDisponible` de `cobro-en-linea/cuenta.ts`. **Produces:**

```ts
export interface DependenciasPagoCorexa { prisma: ClienteBD; proveedor: ProveedorPagos; config: Config; ahora: Date }
export function tokenCorexa(deps: DependenciasPagoCorexa): Promise<{ token: string; vendedorId: string } | null>;
export function pagoCorexaEncendido(tx: ClienteTx): Promise<boolean>; // encendido y con cuenta
export function rutasPagoCorexaPlataforma(prisma: ClienteBD, proveedor: ProveedorPagos | null, config: Config): PluginFastify;
```

Rutas en `/v1/plataforma/pago-corexa`, solo superadmin: `GET /cuenta` → `{ disponible, conectada, encendido, debeReconectar, enCurso }` (`enCurso`: cobros en estado `creado`); `POST /conexion` → `{ url }`; `POST /conexion/vuelta` `{ code, state }`; `PUT /encendido` `{ encendido }`; `DELETE /conexion`.

La vuelta reutiliza la dirección ya registrada en Mercado Pago, `/configuracion/cobro-en-linea/conectado`. El `state` firmado gana un campo `ambito: 'gimnasio' | 'corexa'`.

- [ ] **Step 1: pruebas que fallan.**
  - un administrador recibe 403 en todas las rutas
  - conectar guarda los tokens cifrados y deja `encendido: false`
  - encender sin cuenta → 409
  - el `state` de un gimnasio no sirve aquí ni al revés (400), y ninguno sirve dos veces
  - con un cobro `creado`, desconectar o conectar **otra** cuenta → 409 `Hay pagos en curso. Intenta de nuevo más tarde.`; reconectar la misma → 200
  - dos lecturas simultáneas de un token por vencer lo renuevan una sola vez
  - si Mercado Pago rechaza la renovación, `tokenCorexa` devuelve `null` y `debeReconectar` es `true`; si solo no responde, lanza y no marca nada
  - ninguna respuesta contiene tokens ni `vendedorId`
- [ ] **Step 2:** `pnpm --filter @corexa/api test:integracion pago-corexa-cuenta` → FAIL.
- [ ] **Step 3:** implementar. La renovación sigue a `tokenVigente` (bloqueo de fila, menos de 7 días).
- [ ] **Step 4:** el mismo comando y `cobro-cuenta` → PASS.
- [ ] **Step 5:** commit `feat: cuenta de Mercado Pago de la plataforma`.

### Task 3: Pagar y confirmar

**Files:** Create `cobros.ts`, `confirmar.ts`, `rutas-gimnasio.ts`; Modify `apps/api/src/app.ts`, `apps/api/src/modules/suscripcion/rutas.ts` y su esquema en `packages/shared`, `plataforma/mapeo.ts` (`enLinea` en cada pago), `cobro-en-linea/confirmar.ts` (exportar `elegirPago` y `pagoConPista`); Test `.../gestion/pago-corexa-pagar.test.ts`, `.../gestion/pago-corexa-confirmar.test.ts`.

**Interfaces — Consumes:** Task 1 y 2, `cobroDeUnMes`, `rechazarSoporte`, `MOTIVOS_COBRO`, `MS_ESPERA_SIN_PAGO`. **Produces:**

```ts
export const REFERENCIA_COREXA = /^corexa-([0-9a-f-]{36})$/;
export function puedePagarEnLinea(tx: ClienteTx, p: { gimnasioId: string; hoy: FechaISO }): Promise<boolean>;
export function crearCobroCorexa(tx: ClienteTx, p: { gimnasioId: string; usuarioId: string; ahora: Date }): Promise<{ id: string; monto: number; expiraEn: Date; urlPago: string | null }>;
export function confirmarCobroCorexa(deps: DependenciasPagoCorexa, p: { gimnasioId: string; cobroId: string; pagoProveedorId?: string }): Promise<ResultadoConfirmacion>;
```

Rutas en `/v1/suscripcion/pago-en-linea`, solo administrador y con `rechazarSoporte`: `POST /` sin cuerpo → `{ urlPago }`; `POST /:cobroId/revisar` `{ pagoProveedorId? }` → `{ estado: 'pagado' | 'confirmando' | 'rechazado' | 'en_revision' }`. `GET /v1/suscripcion` agrega `pagoEnLinea: { puede: boolean }`. Título de la preferencia: `COREXA Gym · <plan>`. `urlVuelta`: `<APP_URL>/suscripcion?cobro=<id>`. `urlAviso`: `<API_URL>/v1/pago-corexa/avisos/<codigo_aviso>`.

`crearCobroCorexa` bloquea la suscripción (`exigirSuscripcion`) y reutiliza el cobro `creado`, sin vencer y con igual `monto`, `vigente_desde` y `cubre_hasta`. Para aplicar: bloquear el cobro, bloquear la suscripción, recalcular con `cobroDeUnMes(fila, cobro.fecha, …)` y comparar `monto`, `vigente_desde` y `cubre_hasta`. Si coinciden, `registrarPagoSuscripcion` con `meses: 1`, `fechaPago: cobro.fecha`, `monto: cobro.monto`, `referencia: 'Mercado Pago <id>'`, `claveEnvio: cobro.id`, `enLinea: true`. Si no, Por revisar con `MOTIVOS_COBRO.cambio`.

- [ ] **Step 1: pruebas de pagar que fallan.**
  - crea una preferencia de 39.990 con la cuenta de la plataforma, aunque el gimnasio tenga la suya
  - en prueba cobra el proporcional que muestra `proximoPago`; vencido, también
  - apagado, sin cuenta, suspendida, cancelada, con un aviso de transferencia pendiente o con un pedido de Pro pendiente: `puede: false` y `POST` → 409, sin crear nada
  - staff, entrenador y soporte → 403
  - dos `POST` simultáneos dejan un cobro y la misma `urlPago`
  - si cambia el precio, el siguiente `POST` crea otro cobro
  - si Mercado Pago no responde → 503, y al repetir funciona con el mismo cobro
- [ ] **Step 2: pruebas de confirmar que fallan.**
  - aprobado: `vigente_hasta` pasa a `cubre_hasta`, hay un pago con `enLinea: true` y sin "registrado por", y queda en la auditoría
  - confirmar dos veces, o dos a la vez, crea un solo pago
  - abierto el 24-01 a las 23:50 y aprobado el 25-01 a las 00:10: cubre lo mismo que se mostró
  - rechazado y después aprobado con otra tarjeta: se aplica
  - otro monto, moneda o cuenta → `por_revisar` con su motivo y sin mover la vigencia
  - transferencia confirmada, precio cambiado, suspendida o cancelada entre abrir y pagar → `por_revisar` con `cambio`
  - segundo pago aprobado del mismo cobro → `por_revisar` con `repetido`; devolución y contracargo → `por_revisar`, y el pago **no** se anula
  - un `pagoProveedorId` de otro cobro no aplica nada; el `cobroId` de otro gimnasio → 404
  - con el interruptor apagado después de abrir, el pago se aplica igual
  - sin pago pasadas `MS_ESPERA_SIN_PAGO` desde que expiró → `vencido`
- [ ] **Step 3:** `pnpm --filter @corexa/api test:integracion pago-corexa` → FAIL.
- [ ] **Step 4:** implementar.
- [ ] **Step 5:** el mismo comando, `suscripcion-avisos`, `plataforma` y `cobro-confirmar` → PASS.
- [ ] **Step 6:** commit `feat: pagar la mensualidad de COREXA en línea`.

### Task 4: Avisos, tarea horaria y Por revisar

**Files:** Create `rutas-avisos.ts`; Modify `confirmar.ts`, `rutas-plataforma.ts`, `apps/api/src/app.ts`, `cobro-en-linea/rutas-avisos.ts` (exportar `leerAviso` y la verificación de firma), `recordatorios/ejecutar.ts`; Test `.../gestion/pago-corexa-avisos.test.ts`.

**Interfaces — Consumes:** `confirmarCobroCorexa`, `REFERENCIA_COREXA`. **Produces:**

```ts
export function confirmarPorAvisoCorexa(deps: DependenciasPagoCorexa, p: { codigoAviso: string; pagoProveedorId: string }): Promise<void>;
export function revisarCobrosCorexa(deps: DependenciasPagoCorexa, alFallar?: (error: unknown, cobroId: string) => void): Promise<number>;
```

`POST /v1/pago-corexa/avisos/:codigoAviso`, público, con las mismas respuestas y límite que el de los socios. `GET /v1/plataforma/pago-corexa/por-revisar` → lista `{ id, gimnasio: { id, nombre }, monto, motivo, numeroOperacion, creadoEn }`. `POST /v1/plataforma/pago-corexa/cobros/:id/resolver` `{ nota }` (1 a 300 caracteres).

`revisarCobrosCorexa` lee con `contextoDeCorexa(null)` todos los cobros `creado` y los `rechazado` de las últimas 48 horas, de cualquier gimnasio, activo o no. Corre una vez por ejecución, después de `revisarCobros` y antes de mirar la ventana horaria. `ResumenJob` suma `pagosCorexaRevisados`.

- [ ] **Step 1: pruebas que fallan.**
  - un aviso con el número de pago lo aplica sin que el administrador vuelva
  - código desconocido, referencia sin `corexa-` o tema ajeno → 200 sin cambios; firma inválida → 401; Mercado Pago caído → 503
  - un pago `corexa-…` que llega al aviso de un gimnasio no cambia nada, y el de un socio tampoco en este
  - un aviso de devolución de un pago aplicado lo deja Por revisar
  - la tarea aplica un pago sin aviso, también en un gimnasio **desactivado** y fuera de la ventana horaria
  - una falla en un cobro no detiene al siguiente ni a los recordatorios
  - sin cuenta conectada, la tarea no hace nada
  - resolver exige nota, solo lo hace el superadmin y solo sirve para `por_revisar` (si no, 409)
- [ ] **Step 2:** `pnpm --filter @corexa/api test:integracion pago-corexa-avisos` → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** el mismo comando, `job-recordatorios` y `cobro-confirmar` → PASS.
- [ ] **Step 5:** commit `feat: confirmar solos los pagos de COREXA`.

### Task 5: Pantallas

**Files:** Create `pagar-en-linea.tsx`, `pagos-corexa.tsx`, `apps/admin/e2e/pagar-corexa.spec.ts`; Modify `(panel)/suscripcion/page.tsx`, `(panel)/planes-comerciales/page.tsx`, `(panel)/gimnasios/[id]/page.tsx`, `(panel)/configuracion/cobro-en-linea/conectado/page.tsx`.

Textos exactos:

| Dónde | Texto |
| --- | --- |
| Botón | `Pagar con Mercado Pago` (principal; `Ya transferí` pasa a secundario) |
| Vuelve, confirmado | `Recibimos tu pago. Tu plan está pagado hasta el 25-02-2027.` |
| Vuelve, sin confirmar | `Estamos confirmando tu pago. Puedes cerrar esta página: lo registraremos igual.` |
| Vuelve, rechazado | `Mercado Pago no aprobó el pago. Puedes intentarlo de nuevo.` |
| Vuelve, Por revisar | `Recibimos tu pago y lo estamos revisando. No pagues de nuevo.` |
| Historiales | `Pagado en línea · Mercado Pago` en vez de `Transferido el …` |
| Superadmin, título | `Pagos en línea de COREXA` |
| Superadmin, sin cuenta | `Conecta tu cuenta de Mercado Pago para que los gimnasios te paguen con un botón.` |
| Superadmin, reconectar | `Mercado Pago retiró la autorización. Vuelve a conectar tu cuenta.` |
| Resolver | `Marcar como resuelto`, con `Si este pago debe contar, regístralo primero en la página del gimnasio.` |

Al volver, la página llama a `/revisar` cada 3 segundos, hasta 5 veces, y quita `cobro` y los datos de Mercado Pago de la dirección. La página de vuelta de la conexión usa la ruta de la plataforma si la sesión es de superadmin, y vuelve a `/planes-comerciales`.

- [ ] **Step 1: E2E que falla**, con `/v1/pruebas/pagos/aprobar`: el superadmin conecta y enciende; el administrador paga y ve `Recibimos tu pago`, la nueva vigencia y `Pagado en línea · Mercado Pago`; con un aviso de transferencia pendiente el botón no está; apagado, tampoco; un cobro Por revisar se resuelve con nota. A 375 px no hay desplazamiento horizontal.
- [ ] **Step 2:** correr ese archivo con Playwright → FAIL.
- [ ] **Step 3:** implementar con los componentes de `components/ui`.
- [ ] **Step 4:** ese archivo, `suscripcion`, `plataforma`, `pedir-pro` y `pago-en-linea` → PASS.
- [ ] **Step 5:** commit `feat: botón para pagar COREXA`.

### Task 6: Documentación y verificación final

**Files:** Modify `README.md` (sección **Pagar COREXA en línea**: conectar, encender, motivos Por revisar y requisitos de §7), `CLAUDE.md` (solo Estado del proyecto), la especificación si algo quedó distinto.

- [ ] **Step 1:** escribir la documentación.
- [ ] **Step 2:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:integracion`, E2E completo y `pnpm build` → todo en verde. Informar cantidades reales.
- [ ] **Step 3:** revisar la rama completa y corregir lo importante.
- [ ] **Step 4:** commit `docs: pagar COREXA en línea`. Pedir OK al usuario para subir la rama y abrir el PR.
