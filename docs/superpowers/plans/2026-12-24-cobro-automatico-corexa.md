# Pago automático de COREXA: plan de implementación

> **Postergado el 2026-12-24: no ejecutar.** Lo reemplaza el [plan del botón para pagar](2026-12-24-boton-pagar-corexa.md).

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** cada gimnasio puede inscribir una tarjeta y pagar solo su mensualidad de COREXA, con el dinero en la cuenta de Mercado Pago de DevQuad y el pago registrado sin confirmación manual.

**Architecture:** módulo nuevo `apps/api/src/modules/pago-automatico/`, separado del cobro a socios. COREXA guarda primero lo que quiere (`inscripciones_corexa`, con `desalineada`) y después lo lleva a Mercado Pago fuera de toda transacción. La tarea horaria lee los cargos y es la fuente de verdad. Las tablas de la plataforma las escriben solo el superadmin y un contexto propio de la base (`app.corexa`).

**Tech Stack:** el del repositorio (Fastify, Prisma 7, PostgreSQL con RLS, Zod, Next.js, Vitest, Playwright). Sin dependencias nuevas.

**Spec:** `docs/superpowers/specs/2026-12-24-cobro-automatico-corexa-design.md`

## Global Constraints

- **Puerta de entrada:** no empezar la Task 1 hasta que la prueba real del cobro a socios haya leído bien un primer cargo (previsto 26-12-2026). Si `leerCargo` o `pagoDelCargo` cambian por esa prueba, fusionar eso primero.
- Interruptor de la plataforma **apagado por defecto**. No se enciende en producción hasta cumplir §10 de la especificación.
- Monto: `suscripciones.precio_mensual`, sin IVA, mínimo `MONTO_MINIMO_SUSCRIPCION` (950). Periodo: siempre 1 mes.
- Una subida rige solo en cargos que caen al menos `DIAS_AVISO_SUBIDA` (7) días después de que salió el correo. Holgura antes del vencimiento: `DIAS_HOLGURA_CARGO` (3).
- Nunca llamar a Mercado Pago dentro de una transacción. Nunca devolver ni anular un pago solo.
- La lógica usa `ProveedorPagos`; nada fuera de `mercado-pago.ts` conoce los campos de Mercado Pago.
- Tokens cifrados con `MP_CLAVE_CIFRADO`. Ni tokens ni correos en auditoría, registros o respuestas.
- El repositorio es público: solo datos ficticios en código, pruebas y documentos.
- Textos al usuario y nombres del dominio en español. Ejemplos de monto con formato `$39.990`.
- `pnpm test:integracion` borra `corexa_test`; Prisma exige el consentimiento del usuario.
- Commits según `CLAUDE.md` §2: con OK del usuario, o con su autorización para la sesión.

## Review Focus

1. **El gimnasio transfiere mientras Mercado Pago reintenta una tarjeta rechazada:** no debe pagar dos veces; el pago automático se cancela y un cargo que alcance a pasar queda Por revisar (Task 4 y 5).
2. **El superadmin cambia el precio entre el cargo de las 12:00 y la lectura de la mañana siguiente:** el cargo al precio anterior se aplica (Task 4 y 5).
3. **El administrador abre dos veces la inscripción o vuelve al enlace después del vencimiento:** a lo más una inscripción vigente, y una autorización tardía no se activa (Task 3).
4. **La cuenta de DevQuad pierde la autorización:** ningún gimnasio queda marcado como "falló tu tarjeta", y el superadmin ve que debe reconectar (Task 2 y 6).
5. **Un gimnasio suspendido con una cancelación que no llegó a Mercado Pago:** la tarea la sigue reintentando aunque esté inactivo (Task 6).

## Estructura de archivos

| Archivo | Responsabilidad |
| --- | --- |
| `packages/shared/src/pago-automatico.ts` | Reglas puras: elegibilidad, extensión de un mes, motivo de un cargo |
| `packages/shared/src/esquemas/pago-automatico.ts` | Esquemas Zod de las respuestas y los cuerpos |
| `apps/api/prisma/migrations/20261228000000_pago_automatico_corexa/` | Tablas, contexto `app.corexa`, RLS y funciones |
| `apps/api/src/modules/pago-automatico/cuenta.ts` | Cuenta de la plataforma: conectar, token vigente, interruptor |
| `.../inscripcion.ts` | Inscribir, activar, cancelar |
| `.../alinear.ts` | Reaccionar a cambios de precio, vigencia y cierre |
| `.../sincronizar.ts` | Llevar una inscripción a Mercado Pago |
| `.../cargos.ts` | Leer y aplicar cargos |
| `.../avisos.ts`, `.../correos.ts` | Correos de subida, falla y baja |
| `.../revisar.ts` | Lo que hace la tarea horaria |
| `.../rutas-gimnasio.ts`, `.../rutas-plataforma.ts` | HTTP del administrador y del superadmin |
| `apps/admin/src/components/suscripcion/pago-automatico.tsx` | Tarjeta de Mi suscripción |
| `apps/admin/src/components/plataforma/cuenta-pagos.tsx`, `pago-automatico-gimnasio.tsx` | Pantallas del superadmin |

---

### Task 1: Reglas compartidas y base de datos

**Files:**
- Create: `packages/shared/src/pago-automatico.ts`, `packages/shared/src/pago-automatico.test.ts`, la migración `20261228000000_pago_automatico_corexa/migration.sql`
- Modify: `packages/shared/src/index.ts`, `packages/shared/src/auditoria.ts`, `apps/api/prisma/schema.prisma`, `apps/api/src/lib/db/transaccion.ts`, `apps/api/tests/apoyo/fabricas.ts`
- Test: `apps/api/tests/integracion/seguridad/pago-automatico-aislamiento.test.ts`

**Interfaces — Produces:**

```ts
export type MotivoNoElegible = 'sin_primer_pago' | 'vencida' | 'cerrada' | 'fecha' | 'monto';
export function puedeInscribirse(p: {
  estado: EstadoSuscripcion; vigenteHasta: FechaISO | null; diaCobro: number | null;
  precioMensual: number; hoy: FechaISO;
}): { puede: true; primerCargo: FechaISO } | { puede: false; motivo: MotivoNoElegible };
export function extenderUnMes(vigenteHasta: FechaISO, diaCobro: number): FechaISO;
export function motivoCargoCorexa(p: {
  estadoInscripcion: 'pendiente' | 'activa' | 'cancelada';
  montoCargo: number; moneda: string; mismaCuenta: boolean;
  monto: number; montoAnterior: number | null;
  vigenteHasta: FechaISO; diaCobro: number; hoy: FechaISO;
}): MotivoCobro | null;
```

`ContextoBD` acepta `corexa?: true`, que fija `app.corexa = 'si'` igual que hoy `app.superadmin`. `contextoDeCorexa(gimnasioId: string | null): ContextoBD` vive en `transaccion.ts` y usa el usuario de sistema. Acciones de auditoría: `PAGO_COREXA_CONECTAR`, `_DESCONECTAR`, `_ENCENDER`, `_APAGAR`, `_RENOVACION_FALLIDA`, `_INSCRIBIR`, `_ACTIVAR`, `_CANCELAR`, `_MONTO`, `_APLICAR`, `_RESOLVER` (valores `pago_corexa.<verbo>`).

**Tablas:**

- `cuenta_corexa`: `id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1)`, `vendedor_id`, `access_token_cifrado`, `refresh_token_cifrado`, `token_expira_en`, `encendido` (falso; CHECK: solo con cuenta conectada), `renovacion_fallida_en`, `conectada_por`, `conectada_en`, `state_hash`, `state_expira_en`, `actualizado_en`.
- `inscripciones_corexa`: `id`, `gimnasio_id`, `proveedor_suscripcion_id` (única), `correo_pagador`, `monto`, `monto_anterior`, `monto_nuevo` + `rige_desde` (ambos o ninguno), `aviso_subida_reservado_en`, `aviso_subida_en`, `proximo_cargo`, `estado` (`pendiente`, `activa`, `cancelada`), `desalineada`, `sincronizada_en`, `motivo_cancelacion`, `cancelada_por`, `cancelada_en`, `aviso_fallo_de DATE`, `aviso_baja_en`, `creado_por`, `creado_en`, `actualizado_en`. Índice único parcial por `gimnasio_id` donde `estado <> 'cancelada'`.
- `cargos_corexa`: `id`, `gimnasio_id`, `inscripcion_id`, `proveedor_pago_id` (única), `proveedor_cargo_id`, `monto`, `estado` (`aplicado`, `por_revisar`, `resuelto`), `motivo`, `pago_id` (única), `resuelto_por`, `resuelto_en`, `nota`, `creado_en`. CHECK: `aplicado` exige `pago_id`.
- `pagos_suscripcion.registrado_por` pasa a nulo permitido, con columna nueva `cargo_corexa BOOLEAN NOT NULL DEFAULT false` y `CHECK (cargo_corexa = (registrado_por IS NULL))`.
- `solicitudes_plan.precio_mostrado INTEGER NULL`.

**Permisos:** función `app_es_corexa()` como `app_es_superadmin()`. En las tres tablas nuevas escriben solo `app_es_superadmin() OR app_es_corexa()`; `inscripciones_corexa` y `cargos_corexa` las lee además su gimnasio; `cuenta_corexa`, nadie más. Se agrega `app_es_corexa()` con `gimnasio_id = app_gimnasio_id()` al alta de `pagos_suscripcion` y al cambio de `suscripciones`. `eliminar_gimnasio_vacio()` responde `con_pagos` si hay filas en las tablas nuevas. Funciones `SECURITY DEFINER`, ejecutables solo por `corexa_aplicacion`: `gimnasios_con_pago_automatico()` devuelve los ids, **también inactivos**, con una inscripción no cancelada, desalineada, con baja sin avisar o cancelada hace menos de 10 días; `correos_superadmin()` devuelve los correos de superadmins activos, solo si `app_es_corexa()`.

- [ ] **Step 1: pruebas unitarias que fallan**

```ts
expect(extenderUnMes(f('2027-01-25'), 25)).toBe('2027-02-25');
expect(extenderUnMes(f('2026-12-25'), 25)).toBe('2027-01-25');
expect(puedeInscribirse({ ...base, vigenteHasta: f('2027-01-25'), diaCobro: 25 })).toEqual({ puede: true, primerCargo: '2027-01-25' });
// hoy = 2027-01-10. Motivos: en_prueba o sin_pago → sin_primer_pago; vencida → vencida;
// suspendida o cancelada → cerrada; vence hoy, día 29-31 o vigencia en otro día → fecha; 949 → monto.
// motivoCargoCorexa, vigenteHasta 2027-01-25 y monto 39990:
// hoy 01-26 → null; hoy 01-30 (reintento) → null; hoy 01-21 → fueraDeFecha; hoy 01-22 → null;
// hoy 02-26 → debeVarios; monto 1 → monto; montoAnterior igual al cargo → null;
// USD → moneda; otra cuenta → cuenta; cancelada → suscripcionCancelada (gana a los demás).
```

- [ ] **Step 2:** `pnpm --filter @corexa/shared test pago-automatico` → FAIL por módulo inexistente.
- [ ] **Step 3:** implementar las tres funciones con las firmas de arriba, usando `sumarMesesConDia` y `MOTIVOS_COBRO`. `debeVarios` si `hoy > extenderUnMes(vigenteHasta, diaCobro)`.
- [ ] **Step 4:** el mismo comando → PASS.
- [ ] **Step 5: pruebas de aislamiento que fallan.** Con el rol de la aplicación: un administrador lee su inscripción y no la de otro gimnasio; no puede insertar ni cambiar filas en las tres tablas, ni en `pagos_suscripcion` o `suscripciones`; no lee `cuenta_corexa`; el contexto `corexa` del gimnasio A no escribe en B; `correos_superadmin()` falla sin ese contexto; dos inscripciones vigentes del mismo gimnasio violan la unicidad; un pago sin `registrado_por` y con `cargo_corexa = false` viola el CHECK.
- [ ] **Step 6:** `pnpm --filter @corexa/api test:integracion pago-automatico-aislamiento` → FAIL. Crear migración, modelos y contexto. Repetir → PASS. Correr además `eliminar` y `suscripcion` de integración → PASS.
- [ ] **Step 7:** commit `feat: reglas y tablas del pago automático de COREXA`.

### Task 2: Cuenta de la plataforma

**Files:** Create `cuenta.ts`, `rutas-plataforma.ts`, `packages/shared/src/esquemas/pago-automatico.ts`; Modify `apps/api/src/app.ts`, `cobro-en-linea/cuenta.ts` (ámbito del `state`); Test `apps/api/tests/integracion/gestion/pago-automatico-cuenta.test.ts`.

**Interfaces — Consumes:** `crearState`, `leerState`, `hashDeNonce`, `errorDeConexion` de `cobro-en-linea/cuenta.ts`. **Produces:**

```ts
export function tokenCorexa(deps: { prisma; proveedor; config }): Promise<{ token: string; vendedorId: string } | null>;
export function pagoAutomaticoEncendido(tx: ClienteTx): Promise<boolean>; // encendido y con cuenta
export function rutasPagoAutomaticoPlataforma(deps: DependenciasPago): PluginFastify; // prefijo /v1/plataforma/pago-automatico
export interface DependenciasPago { prisma: ClienteBD; proveedor: ProveedorPagos | null; config: Config; segundoPlano: SegundoPlano; canales: Canales }
```

Rutas, todas con `plataforma.gestionar`: `GET /cuenta` → `{ disponible, conectada, encendido, debeReconectar, vivos, sinTerminar, sinConfirmar }`; `POST /conexion`; `POST /conexion/vuelta`; `PUT /encendido`; `DELETE /conexion`; `POST /cancelar-todos` (se implementa en la Task 4). Aparte, `POST /v1/plataforma/gimnasios/:id/pago-automatico/cancelar` (Task 3). La vuelta de Mercado Pago reutiliza la dirección ya registrada `/configuracion/cobro-en-linea/conectado`, para no tocar la aplicación de Mercado Pago. El `state` lleva un ámbito (`corexa`) para que uno de un gimnasio no sirva aquí, ni al revés.

- [ ] **Step 1: pruebas que fallan.** Un administrador recibe 403 en todas; conectar deja los tokens cifrados y `encendido: false`; no se enciende sin cuenta (409); el `state` de un gimnasio no sirve (400) ni sirve dos veces; con una inscripción activa, pendiente en Mercado Pago o cancelada sin confirmar, desconectar y conectar **otra** cuenta dan 409, y reconectar la misma da 200; un token por vencer se renueva una sola vez con dos lecturas simultáneas; si Mercado Pago rechaza la renovación, `tokenCorexa` devuelve `null`, `debeReconectar` es `true` y ninguna inscripción cambia; ninguna respuesta contiene tokens ni `vendedorId`.
- [ ] **Step 2:** `pnpm --filter @corexa/api test:integracion pago-automatico-cuenta` → FAIL.
- [ ] **Step 3:** implementar. La renovación sigue a `tokenVigenteEnTx` (bloqueo de fila); si el rechazo es definitivo, anota `renovacion_fallida_en` y apaga, sin cancelar inscripciones.
- [ ] **Step 4:** el mismo comando y `cobro-automatico-alinear` → PASS.
- [ ] **Step 5:** commit `feat: cuenta de Mercado Pago de la plataforma`.

### Task 3: Inscribir, activar y cancelar

**Files:** Create `inscripcion.ts`, `sincronizar.ts`, `rutas-gimnasio.ts`; Modify `apps/api/src/app.ts`, `apps/api/src/modules/suscripcion/rutas.ts` y su esquema; Test `.../gestion/pago-automatico-inscripcion.test.ts`.

**Interfaces — Consumes:** Task 1 y 2. **Produces:**

```ts
export function cancelarInscripcion(tx: ClienteTx, i: InscripcionCorexa, motivo: MotivoBajaCorexa, ahora: Date, usuarioId?: string | null): Promise<void>;
export type MotivoBajaCorexa = 'gimnasio' | 'superadmin' | 'mercado_pago' | 'expirada' | 'fecha' | 'cierre' | 'monto_minimo';
export function sincronizarInscripcion(deps: DependenciasPago & { ahora: Date }, gimnasioId: string, id: string): Promise<{ urlInscripcion: string | null; alineada: boolean }>;
export function refrescarInscripcion(deps, gimnasioId: string, id: string): Promise<'activada' | 'cancelada' | 'sin_cambios'>;
```

Rutas en `/v1/suscripcion/pago-automatico`, solo administrador y con `rechazarSoporte`: `POST /` `{ correo }` → 201 `{ urlInscripcion }`; `POST /revisar`; `POST /cancelar` → 204. `GET /v1/suscripcion` agrega `pagoAutomatico: { ofrecido, puede, motivo, monto, primerCargo, inscripcion: { estado, monto, proximoCargo, montoNuevo, rigeDesde, falloCargo, cancelacionConfirmada } | null }`. Referencia en Mercado Pago: `corexa-plat-<id>`. Título: `COREXA Gym · <plan>`. `urlVuelta`: `<APP_URL>/suscripcion?pago=revisar`.

- [ ] **Step 1: pruebas que fallan.** Inscribir crea en el proveedor un cargo mensual de 39.990 con inicio en `vigente_hasta` y usa la cuenta de la plataforma, no la del gimnasio; con el interruptor apagado o un motivo de `puedeInscribirse` responde 409 y no crea nada; staff, entrenador y soporte reciben 403; dos solicitudes simultáneas dejan una sola vigente; repetir antes de 55 minutos con el mismo correo reutiliza el enlace, y con otro correo o más tarde cancela la anterior; al autorizar y revisar queda `activa`; si se autoriza cuando `vigente_hasta` ya no es `proximo_cargo`, o ya pasó, queda `cancelada` (`fecha`) aquí y allá; una remota de otra cuenta o referencia no cambia nada; cancelar con Mercado Pago caído responde 204, deja `desalineada` y muestra `cancelacionConfirmada: false`; cancelar funciona con el interruptor apagado; el superadmin cancela la de un gimnasio (`superadmin`) y un administrador recibe 403 en esa ruta; cancelada en Mercado Pago pasa a `cancelada` (`mercado_pago`).
- [ ] **Step 2:** `pnpm --filter @corexa/api test:integracion pago-automatico-inscripcion` → FAIL.
- [ ] **Step 3:** implementar. `sincronizarInscripcion` crea, cambia el monto o cancela allá y marca alineada solo si la fila no cambió mientras tanto, como `cobro-automatico/sincronizar.ts`. `proximo_cargo` lo fija COREXA y nunca se pisa con la fecha de Mercado Pago.
- [ ] **Step 4:** el mismo comando y `suscripcion` → PASS.
- [ ] **Step 5:** commit `feat: inscribir y cancelar el pago automático de COREXA`.

### Task 4: Cambios de precio, vigencia y cierre

**Files:** Create `alinear.ts`; Modify `plataforma/guardar-suscripcion.ts`, `plataforma/pagos.ts`, `plataforma/solicitudes-plan.ts`, `plataforma/rutas.ts` (anular, suspender, cancelar), `gimnasios/rutas.ts` (desactivar), `suscripcion/rutas.ts` (guarda `precio_mostrado`), `rutas-plataforma.ts`; Test `.../gestion/pago-automatico-alinear.test.ts`.

**Interfaces — Consumes:** `cancelarInscripcion`, `sincronizarInscripcion`. **Produces:**

```ts
/** En la transacción del cambio. Devuelve el id tocado, para sincronizar después de confirmar. */
export function alinearPagoAutomatico(tx: ClienteTx, p: {
  gimnasioId: string; ahora: Date; usuarioId: string | null;
  cierre?: boolean; precioAceptado?: number | null;
}): Promise<string | null>;
export function promoverMontoNuevo(tx: ClienteTx, i: InscripcionCorexa, ahora: Date): Promise<boolean>;
```

Orden de reglas: `cierre` → cancela (`cierre`); `vigente_hasta` o día de cobro distinto de `proximo_cargo` → cancela (`fecha`); precio menor a 950 → cancela (`monto_minimo`); baja, o subida hasta `precioAceptado` → cambia `monto` ahora; otra subida → anota `monto_nuevo` y `rige_desde` (`rigeDesdeSubida`), sin tocar `monto`. Si `monto` cambia el día de `proximo_cargo` o después, el valor viejo queda en `monto_anterior`. `app.sincronizarPagoCorexa(gimnasioId, id)` corre en segundo plano, como `decorarSincronizacion`.

- [ ] **Step 1: pruebas que fallan.** Bajar de 39.990 a 30.000 llega al proveedor; subir a 45.000 no llega y queda anotado; volver al precio original borra la subida anotada; confirmar Pro con el precio mostrado cambia el monto sin 7 días, y con uno mayor lo anota como subida; una solicitud sin `precio_mostrado` (anterior a esta versión) sigue la regla de 7 días; transferir 3 meses, anular el último pago o cambiar el día de cobro cancelan (`fecha`) aquí y allá; **transferir después de un cargo rechazado también cancela**; suspender, cancelar y desactivar cancelan (`cierre`) y no dan 409 por esto; el 409 por cobros a socios sigue igual; si la operación falla, la inscripción no cambia; `POST /cancelar-todos` cancela las de todos los gimnasios; cambiar el precio el día del cargo guarda `monto_anterior`.
- [ ] **Step 2:** `pnpm --filter @corexa/api test:integracion pago-automatico-alinear` → FAIL.
- [ ] **Step 3:** implementar y llamar a `alinearPagoAutomatico` al final de cada operación listada. `registrarPagoSuscripcion` no la llama cuando el pago viene de un cargo.
- [ ] **Step 4:** el mismo comando, `plataforma`, `suscripcion` y `cobro-automatico` → PASS.
- [ ] **Step 5:** commit `feat: el pago automático sigue los cambios de la suscripción`.

### Task 5: Aplicar los cargos

**Files:** Create `cargos.ts`; Modify `plataforma/pagos.ts`, `plataforma/mapeo.ts`, `rutas-plataforma.ts`; Test `.../gestion/pago-automatico-cargos.test.ts`.

**Interfaces — Consumes:** `motivoCargoCorexa`, `extenderUnMes`, `promoverMontoNuevo`, `tokenCorexa`, `ProveedorPagos.buscarCargos`. **Produces:**

```ts
export function aplicarCargo(deps, gimnasioId: string, inscripcionId: string, pago: PagoProveedor, vendedorId: string): Promise<'aplicado' | 'por_revisar' | 'sin_cambios'>;
/** `leido: false` si Mercado Pago no respondió o no hay token: no se puede concluir que falló la tarjeta. */
export function revisarCargosCorexa(deps, gimnasioId: string): Promise<{ aplicados: number; leido: boolean }>;
```

`POST /v1/plataforma/gimnasios/:id/cargos-corexa/:cargoId/resolver` `{ nota }`. Un cargo aplicado crea un `pagos_suscripcion` (`meses: 1`, `cargo_corexa: true`, `registrado_por: null`, `referencia: 'Mercado Pago <id>'`), mueve `vigente_hasta` con `extenderUnMes`, deja `proximo_cargo` igual, limpia `monto_anterior` y promueve la subida que corresponda.

- [ ] **Step 1: pruebas que fallan.** Un cargo del 25-01 leído el 26 deja `vigente_hasta` en 25-02 y un pago de 39.990; uno cobrado el 29-01 también llega a 25-02; aplicarlo dos veces, o dos procesos a la vez, crea un solo pago; un segundo pago del mismo cargo queda `cargoRepetido`; cada motivo de `motivoCargoCorexa` deja `por_revisar` sin mover la vigencia; un cargo al `monto_anterior` se aplica; un cargo sobre una inscripción cancelada queda Por revisar; devolución y contracargo de uno aplicado quedan Por revisar **sin anular el pago**; uno rechazado o pendiente no deja fila; una subida avisada con `rige_desde` en el nuevo próximo cargo pasa a `monto`; resolver exige nota y solo lo hace el superadmin; anular el pago de un cargo lo puede hacer el superadmin y cancela la inscripción (`fecha`).
- [ ] **Step 2:** `pnpm --filter @corexa/api test:integracion pago-automatico-cargos` → FAIL.
- [ ] **Step 3:** implementar, bloqueando la fila de `suscripciones` antes de decidir. Se revisan los cargos de los últimos 10 días.
- [ ] **Step 4:** el mismo comando y `plataforma` → PASS.
- [ ] **Step 5:** commit `feat: aplicar los cargos del pago automático de COREXA`.

### Task 6: Tarea horaria y correos

**Files:** Create `revisar.ts`, `avisos.ts`, `correos.ts`; Modify `recordatorios/ejecutar.ts`, `lib/db/sin-contexto.ts`; Test `.../gestion/pago-automatico-tarea.test.ts`, `apps/api/tests/unit/pago-automatico-correos.test.ts`.

**Interfaces — Produces:** `revisarPagosCorexa(deps & { ahora: Date; enVentana: boolean; alFallar }): Promise<{ gimnasios: number; aplicados: number; alineadas: number; avisos: number }>`, llamada desde `ejecutarRecordatorios` después de `revisarCobros` y antes de mirar la ventana.

Por gimnasio de `gimnasios_con_pago_automatico()`, en este orden: refrescar, leer cargos, promover subidas, sincronizar, enviar correos. Las inscripciones sin terminar de más de 7 días se cancelan (`expirada`).

| Correo | Para | Asunto |
| --- | --- | --- |
| Subida | `correo_pagador` | `Tu mensualidad de COREXA cambia a $45.000 desde el 25-03-2027` |
| Cargo fallido | Administradores activos, y aparte los superadmins | `No pudimos cobrar tu mensualidad de COREXA` / `Falló el pago automático de <gimnasio>` |
| Baja (`mercado_pago` o `fecha`) | Los mismos | `Se canceló tu pago automático de COREXA` / `Se canceló el pago automático de <gimnasio>` |

- [ ] **Step 1: pruebas que fallan.** La tarea aplica un cargo sin aviso de Mercado Pago; un gimnasio **suspendido** con una cancelación sin confirmar la reintenta; el aviso de falla sale una sola vez por `proximo_cargo`, desde el día siguiente al vencimiento; **no sale si `leido` es falso** ni si el cargo se aplicó en esa misma corrida; fuera de la ventana no sale ningún correo y no se pierde; si el correo de subida falla, `aviso_subida_en` queda nulo y la subida no rige; al enviarse, `rige_desde` se recalcula con ese día; una falla en un gimnasio no detiene al siguiente; con el proveedor apagado no hace nada. Unitaria: los correos escapan el nombre del gimnasio y no incluyen el correo del pagador.
- [ ] **Step 2:** `pnpm --filter @corexa/api test:integracion pago-automatico-tarea` → FAIL.
- [ ] **Step 3:** implementar, con la reserva de envío de `cobro-automatico/avisos.ts` para no repetir correos.
- [ ] **Step 4:** el mismo comando y `recordatorios` → PASS.
- [ ] **Step 5:** commit `feat: tarea y correos del pago automático de COREXA`.

### Task 7: Pantallas

**Files:** Create los tres componentes de la tabla de archivos y `apps/admin/e2e/pago-automatico-corexa.spec.ts`; Modify `(panel)/suscripcion/page.tsx`, `(panel)/planes-comerciales/page.tsx`, `(panel)/gimnasios/[id]/page.tsx`, `(panel)/configuracion/cobro-en-linea/conectado/page.tsx`, `plataforma/fila-gimnasio.tsx`, `plataforma/dialogo-pago.tsx`, `suscripcion/dialogo-pedir-pro.tsx`; en la API, `pagoAutomatico` en `GET /gimnasios/:id` y en `GET /resumen`.

Textos exactos: los de §4 y §5 de la especificación, más estos:

- Confirmar cancelación: `No se te cobrará más. Tu plan sigue pagado hasta el 25-01-2027.`
- Falla: `No pudimos cobrar tu mensualidad. Mercado Pago puede reintentar. Si transfieres, el pago automático se cancela y podrás activarlo de nuevo.`
- Sin confirmar: `Cancelado. Estamos avisando a Mercado Pago.`
- `fecha`, cuando no puede inscribirse: `Tu próximo pago es proporcional. Hazlo por transferencia y después podrás activar el pago automático.`
- Al registrar un pago a mano: `Este gimnasio tiene pago automático. Si cambia su vigencia, se cancelará y tendrá que inscribir su tarjeta de nuevo.`
- En Pedir Pro: `Desde el próximo cargo se cobrarán $59.990 en tu tarjeta.`

- [ ] **Step 1: E2E que falla**, con `/v1/pruebas/suscripciones/autorizar` y `/cobrar`: el superadmin conecta y enciende; el administrador inscribe y ve `Próximo cargo: $39.990 el …`; el superadmin ve la etiqueta **Pago automático**; tras un cargo y la tarea, el historial muestra **Tarjeta · Mercado Pago** y la nueva vigencia; el administrador cancela. Con el interruptor apagado, la tarjeta no aparece. A 375 px no hay desplazamiento horizontal.
- [ ] **Step 2:** correr ese archivo con Playwright → FAIL.
- [ ] **Step 3:** implementar con los componentes de `components/ui`. La página de vuelta llama a la ruta de la plataforma si la sesión es de superadmin, y vuelve a `/planes-comerciales`.
- [ ] **Step 4:** ese archivo, `suscripcion`, `plataforma`, `pedir-pro` y `pago-en-linea` → PASS.
- [ ] **Step 5:** commit `feat: pantallas del pago automático de COREXA`.

### Task 8: Documentación y verificación final

**Files:** Modify `README.md` (sección **Pago automático de COREXA**: encender, motivos Por revisar, qué lo cancela, prueba real y requisitos de §10), `CLAUDE.md` (solo Estado del proyecto), la especificación (diferencias con lo construido y propuesta de texto legal, **sin aplicarla** en `apps/admin/src/legal/`).

- [ ] **Step 1:** escribir la documentación.
- [ ] **Step 2:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:integracion`, E2E completo y `pnpm build` → todo en verde. Informar cantidades reales.
- [ ] **Step 3:** revisar la rama completa y corregir lo importante.
- [ ] **Step 4:** commit `docs: pago automático de COREXA` y PR a `main`, **sin fusionar**. Publicar API y panel juntos requiere el OK del usuario; la función queda apagada.
- [ ] **Step 5:** después de publicar, y antes de encenderla para gimnasios, cumplir §10 de la especificación: conectar la cuenta real, prueba propia con un cargo devuelto, segundo cargo del cobro a socios, revisión tributaria y legal.
