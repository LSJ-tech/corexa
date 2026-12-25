# Avisos de COREXA: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** cada gimnasio recibe un correo antes de que venza su mensualidad de COREXA, y el superadmin se entera por correo de lo que falla o espera su respuesta.

**Architecture:** módulo nuevo `apps/api/src/modules/avisos-corexa/`. Los avisos a gimnasios y el resumen de la mañana son dos pasos más de la tarea diaria, con el contexto `app.corexa`; los errores de la API salen de un gancho en el manejo de errores, con la dirección en memoria. Todo usa el canal de correo que ya existe.

**Tech Stack:** el del repositorio (Fastify, Prisma 7, PostgreSQL con RLS, Zod, Next.js, Vitest, Playwright). Sin dependencias ni variables nuevas.

**Spec:** `docs/superpowers/specs/2026-12-24-avisos-de-corexa-design.md`

## Global Constraints

- El interruptor de los avisos a gimnasios nace **apagado**. Sin correo para alertas, no hay alertas.
- Un aviso sale **una sola vez** por administrador, tipo y fecha, entre las 9:00 y las 20:59 de Chile.
- Una falla al avisar nunca detiene los cobros, los recordatorios ni la API.
- Ningún correo lleva datos de socios. Los del gimnasio no llevan datos bancarios ni enlaces que entren sin contraseña.
- El correo para alertas no sale en auditoría, registros ni en la sesión de un gimnasio.
- De un error solo se informa `tipoDeError(error)`; nunca su mensaje ni la dirección real de la solicitud.
- El monto y la fecha salen de `cobroDeUnMes`.
- Nunca llamar al proveedor de correo dentro de una transacción.
- Todo envío consulta antes `canales.correoPermitido`; si no lo permite, no se envía (para las alertas, como si no hubiera correo).
- Repositorio público: solo datos ficticios. Textos y nombres del dominio en español. Montos como `$39.990`, fechas como `25-01-2027`.
- `pnpm test:integracion` borra `corexa_test`; Prisma exige el consentimiento del usuario. No correr integración y E2E a la vez.
- Commits según `CLAUDE.md` §2. Sin subir ni fusionar sin OK del usuario.

## Review Focus

1. **El proceso muere justo después de enviar:** el siguiente intento usa la misma clave el mismo día; si ya es otro día, no se repite (Task 3).
2. **Se encienden los avisos con gimnasios ya vencidos o a un día de vencer:** cada uno recibe solo el que corresponde hoy (Task 3).
3. **El superadmin corre el vencimiento, o anula un pago:** la fecha nueva tiene su propio aviso; la que ya se avisó no se repite (Task 3).
4. **El correo para alertas está mal escrito o el proveedor lo rechaza:** lo dice la muestra, y la tarea termina en falla (Task 2 y 4).
5. **Abre el enlace del correo alguien que no puede ver _Mi suscripción_:** entra a su Inicio, sin error (Task 6).

## Estructura de archivos

En cada tarea, un archivo sin carpeta es del módulo `avisos-corexa/`; `recordatorios/`, `plataforma/` y `pago-corexa/`, de `apps/api/src/modules/`.

| Archivo                                                                    | Responsabilidad                                        |
| -------------------------------------------------------------------------- | ------------------------------------------------------ |
| `packages/shared/src/suscripciones.ts`                                     | `avisoDeSuscripcion`: qué aviso corresponde hoy        |
| `apps/api/prisma/migrations/20261224000100_avisos_corexa/migration.sql`    | Tabla, ajustes y permisos                              |
| `apps/api/src/modules/avisos-corexa/ajustes.ts`                            | Leer el interruptor y el correo para alertas           |
| `.../textos.ts`                                                            | Todos los correos del módulo                           |
| `.../gimnasios.ts`                                                         | Paso de la tarea: avisos a los gimnasios               |
| `.../resumen.ts`                                                           | Paso de la tarea: resumen de la mañana                 |
| `.../alertas-api.ts`                                                       | Errores 500 y tarea que no corre, desde la API         |
| `apps/api/src/modules/recordatorios/fallas.ts`                             | Junta las fallas de una ejecución                      |
| `apps/admin/src/components/plataforma/avisos-correo.tsx`                   | Tarjeta de Planes comerciales                          |
| `apps/admin/src/lib/destino.ts`                                            | Página pedida antes de iniciar sesión                  |

---

### Task 1: Regla, tabla y permisos

**Files:**

- Create: la migración; `apps/api/tests/integracion/seguridad/avisos-corexa-aislamiento.test.ts`
- Modify: `packages/shared/src/suscripciones.ts` y su prueba, `apps/api/prisma/schema.prisma`, `apps/api/prisma/seed/sembrar.ts` (borrar `avisos_corexa` antes que usuarios y gimnasios)

**Interfaces — Produces:**

```ts
export const DIAS_CORREO_POR_VENCER = 5; // no es DIAS_AVISO_SUSCRIPCION (7)
export const TIPOS_AVISO_COREXA = ['por_vencer', 'vencimiento', 'prueba'] as const;
export type TipoAvisoCorexa = (typeof TIPOS_AVISO_COREXA)[number];
/** `fecha`: el vencimiento o el fin de la prueba al que se refiere. */
export function avisoDeSuscripcion(
  datos: DatosEstadoSuscripcion,
): { tipo: TipoAvisoCorexa; fecha: FechaISO } | null;
```

Con `d` = días que faltan para `vigenteHasta`: de 5 a 1, `por_vencer`; de 0 a −7 (`DIAS_GRACIA_SUSCRIPCION`), `vencimiento`. Con `vigenteHasta` nulo y de 3 (`DIAS_AVISO_PRUEBA`) a 0 días para `pruebaHasta`, `prueba`. Suspendida, cancelada o cualquier otro caso, `null`.

**Tabla `avisos_corexa`:** `id`, `gimnasio_id`, `usuario_id` (llaves con `RESTRICT`), `tipo` (CHECK), `fecha DATE`, `estado` (`pendiente` por defecto, `enviando`, `enviado`, `fallido`; CHECK), `intentos SMALLINT` (0), `reintentable BOOLEAN` (falso), `intentado_el DATE NULL` (día de Chile del último intento), `error VARCHAR(300)`, `proveedor_mensaje_id VARCHAR(200)`, `enviado_en`, `creado_en`, `actualizado_en`. Única por `(usuario_id, tipo, fecha)`; índice por `(gimnasio_id, id)`.

**Permisos:** leer, superadmin, o corexa con `gimnasio_id = app_gimnasio_id()`; alta y cambios, solo corexa con su gimnasio y un usuario de ese gimnasio (el `EXISTS` de `suscripciones_push`). Sin DELETE; el UPDATE no incluye gimnasio, usuario, tipo ni fecha.

**Ajustes:** claves nuevas `avisos_vencimiento` (`si` o `no`) y `correo_alertas` (vacío = sin correo). La política de lectura pasa a: superadmin, corexa, o un gimnasio **solo para** `datos_transferencia`, `datos_proveedor` y `dia_cobro`. `eliminar_gimnasio_vacio()` borra también `avisos_corexa`, antes que los usuarios.

- [ ] **Step 1: pruebas que fallan.** Unitarias de `avisoDeSuscripcion`: 6 días antes `null`; 5 y 1, `por_vencer`; 0, −1 y −7, `vencimiento`; −8, `null`; prueba a 4 días `null`, a 3 y a 0 `prueba`, a −1 `null`; con pago y prueba manda el pago; suspendida y cancelada, `null`. De integración, con el rol de la aplicación:
  - `un administrador no lee ni escribe avisos_corexa`
  - `el contexto corexa del gimnasio A no lee ni escribe los de B, ni uno de A con un usuario de B`
  - `el superadmin los lee y no los escribe`
  - `un administrador lee los datos para transferir y no lee correo_alertas ni avisos_vencimiento`
  - `el contexto corexa sin gimnasio lee los ajustes y no los escribe`
  - `un gimnasio vacío con avisos se elimina`
- [ ] **Step 2:** `pnpm --filter @corexa/shared test suscripciones` y `pnpm --filter @corexa/api test:integracion avisos-corexa-aislamiento` → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** los mismos comandos, `plataforma`, `terminos`, `gimnasios-alta-baja` y `pnpm db:drift` → PASS.
- [ ] **Step 5:** commit `feat: tabla y permisos de los avisos de COREXA`.

### Task 2: Ajustes, textos y muestra

**Files:** Create `ajustes.ts`, `textos.ts`, `apps/api/tests/unit/avisos-corexa-textos.test.ts`, `apps/api/tests/integracion/gestion/avisos-corexa-ajustes.test.ts`; Modify `packages/shared/src/esquemas/plataforma.ts`, `apps/api/src/modules/plataforma/rutas.ts`, `apps/api/src/modules/mensajeria/diseno.ts`, `apps/api/src/app.ts`.

**Interfaces — Consumes:** `contextoDeCorexa`, `esquemaEmail`, `Canales`. **Produces:**

```ts
export function leerAjustesAvisos(
  prisma: ClienteBD,
): Promise<{ avisosVencimiento: boolean; correoAlertas: string | null }>;

export interface Correo { asunto: string; texto: string; html: string }
export function correoDeAviso(
  d: { tipo: TipoAvisoCorexa; fecha: FechaISO; hoy: FechaISO; nombre: string; gimnasio: string;
       plan: string; monto: number; cubreHasta: FechaISO },
  appUrl: string,
): Correo;
export function correoDeResumen(d: { espera: string[]; fallas: string[] }, appUrl: string): Correo;

// diseno.ts: las filas de `comprobante`, sin "Pago confirmado".
export function datos(filas: [rotulo: string, valor: string][]): string;
```

`GET` y `PUT /v1/plataforma/ajustes` suman `avisosVencimiento: boolean` y `correoAlertas: string | null`; al guardar los dos son opcionales y `correoAlertas: null` lo quita. La auditoría anota `{ clave, antes, despues }` del interruptor y `{ clave, definido: boolean }` del correo. `POST /v1/plataforma/avisos/muestra`, sin cuerpo y solo superadmin → 204; sin correo, 409 `Guarda primero el correo para alertas.`; si no se pudo enviar, 503 `No pudimos enviar la muestra. Revisa el correo e intenta de nuevo.` Manda `correoDeAviso` (`Ana`, `Gimnasio Ejemplo`, `Básico`, `$39.990`, vence en 5 días) y `correoDeResumen`, con `[Muestra]` al principio del asunto.

| Aviso                     | Asunto                                          | Primera frase, después de `Hola Ana,`                                                                                              |
| ------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `por_vencer`              | `Tu mensualidad de COREXA vence el 25-01-2027`  | `la mensualidad de COREXA de Gimnasio Ejemplo vence el 25-01-2027.`                                                                |
| `vencimiento`, ese día    | `Tu mensualidad de COREXA vence hoy`            | `la mensualidad de COREXA de Gimnasio Ejemplo vence hoy.`                                                                          |
| `vencimiento`, después    | `Tu mensualidad de COREXA venció el 25-01-2027` | `la mensualidad de COREXA de Gimnasio Ejemplo venció el 25-01-2027.`                                                               |
| `prueba` (`termina hoy`)  | `Tu prueba de COREXA termina el 25-01-2027`     | `la prueba gratis de COREXA de Gimnasio Ejemplo termina el 25-01-2027. Para seguir usándolo, paga tu primera mensualidad.`          |

Filas: `Plan`, `Monto` (`Si pagas hoy` si `fecha < hoy`) y `Cubre hasta`. Botón `Ir a Mi suscripción`, a `<APP_URL>/suscripcion`. Cierre: `Si ya pagaste, no tienes que hacer nada. COREXA nunca te pide contraseñas ni datos de tu tarjeta por correo.`

Resumen: asunto `COREXA: 1 cosa que revisar` o `COREXA: 3 cosas que revisar`; secciones `Espera tu respuesta` y `Falló desde el último resumen`, solo si tienen algo, con 20 líneas como máximo cada una y `y 5 más`; botón `Entrar a COREXA`, a `<APP_URL>/gimnasios`.

- [ ] **Step 1: pruebas que fallan.** Unitarias: cada fila de la tabla, el rótulo `Si pagas hoy`, el nombre del gimnasio escapado en el HTML, singular y plural del resumen, 25 líneas dejan 20 y `y 5 más`. De integración:
  - parten en `false` y `null`; se guardan por separado, y guardar uno no cambia el otro
  - un correo no válido → 400; `null` lo quita
  - un administrador → 403 en las tres rutas
  - la auditoría no contiene la dirección
  - la muestra manda dos correos a la dirección guardada; sin correo → 409 y nada enviado; con `programarFallo` → 503
- [ ] **Step 2:** `pnpm --filter @corexa/api test avisos-corexa` y `pnpm --filter @corexa/api test:integracion avisos-corexa-ajustes` → FAIL.
- [ ] **Step 3:** implementar. `rutasPlataforma` pasa a recibir `(prisma, { canales, config })`.
- [ ] **Step 4:** los mismos comandos, `plataforma` y `dia-de-cobro` → PASS.
- [ ] **Step 5:** commit `feat: ajustes y textos de los avisos de COREXA`.

### Task 3: Avisos a los gimnasios

**Files:** Create `gimnasios.ts`, `apps/api/tests/integracion/gestion/avisos-corexa-gimnasios.test.ts`; Modify `apps/api/src/modules/pago-corexa/cobros.ts`, `recordatorios/ejecutar.ts`, `jobs/recordatorios.ts`, `plataforma/rutas.ts` y `esquemaDetalleGimnasioPlataforma`.

**Interfaces — Consumes:** `avisoDeSuscripcion`, `leerAjustesAvisos`, `correoDeAviso`, `gimnasiosParaJob`, `enVentanaDeEnvio`. **Produces:**

```ts
// pago-corexa/cobros.ts: lo que revisa hoy `puedePagarEnLinea`, sin mirar si el botón está encendido.
/** El mes que el gimnasio debería pagar hoy; nulo si no hay nada que cobrar, está suspendida o cancelada, o hay un pago, un aviso o un pedido sin resolver. */
export function mensualidadPorCobrar(tx: ClienteTx, p: { gimnasioId: string; hoy: FechaISO }):
  Promise<{ suscripcion: NonNullable<Awaited<ReturnType<typeof leerSuscripcion>>>; cobro: CobroSuscripcion } | null>;

// avisos-corexa/gimnasios.ts
export function avisarGimnasios(deps: {
  prisma: ClienteBD; canales: Canales; appUrl: string; reloj: Reloj;
  registrar?: Registrar; pausar?: () => Promise<void>;
}): Promise<{ enviados: number; fallidos: number; errores: number; sinCupo: boolean }>;
```

`OpcionesJob` suma `avisosCorexa?: { appUrl: string } | null` (sin esto, el paso se omite) y `ResumenJob`, `avisosCorexa` y `avisosCorexaFallidos`. Corre dentro de la ventana, después de `revisarPagosCorexa` y antes de `recorrer`; `sinCupo` deja `cupo.agotado`. Eventos: `aviso_corexa`, `error_aviso_corexa` (un gimnasio) y `error_avisos_corexa` (el paso completo). `esquemaDetalleGimnasioPlataforma` suma `ultimoAviso: { tipo, enviadoEn } | null`, el último `enviado`.

Destinatarios: `activo`, rol `admin`, `soporteDeId` nulo y `canales.correoPermitido`. Por cada uno, en una transacción: `mensualidadPorCobrar` y `avisoDeSuscripcion`, alta con `ON CONFLICT DO NOTHING` y toma con un solo `UPDATE … RETURNING`:

```sql
-- pasa a 'enviando', suma un intento y anota intentado_el = hoy
WHERE estado = 'pendiente'
   OR (intentado_el = :hoy AND intentos < 3
       AND ((estado = 'fallido' AND reintentable)
         OR (estado = 'enviando' AND actualizado_en < :ahora - interval '30 minutes')))
```

El envío va fuera de la transacción, con la clave `aviso-corexa-<id>-<hoy>`. Sin cupo y sin duda, vuelve a `pendiente` sin gastar el intento. Al empezar el paso, lo que quedó `enviando` o reintentable de **otro día** pasa a `fallido` definitivo (`resultado incierto` si no tenía error).

- [ ] **Step 1: pruebas que fallan** (reloj fijo, `CanalFake`):
  - `5 días antes sale a cada administrador activo, una vez aunque la tarea corra cinco veces`; no a staff, entrenador, soporte ni administrador desactivado
  - `si la tarea no corrió ese día, sale al siguiente`, y `el día que vence sale el segundo`
  - `con los avisos recién encendidos, uno vencido hace 2 días recibe solo "venció" y uno que vence mañana solo "vence el"`; vencido hace 8, nada
  - `en prueba sale 3 días antes`; si ya pagó, no
  - el monto y la fecha del correo son los de `proximoPago` en `GET /v1/suscripcion`, y el texto no contiene los datos para transferir
  - no sale: interruptor apagado, gimnasio desactivado, suspendida, cancelada, transferencia avisada, pago de COREXA por revisar, pedido de Pro. Al rechazar la transferencia al día siguiente, sale
  - no sale a las 8:59 ni a las 21:00
  - `con el vencimiento corrido un mes sale el de la fecha nueva; de vuelta en la anterior, no se repite`
  - `un fallo reintentable se repite el mismo día con la misma clave, hasta 3 veces`; uno definitivo, no
  - `una fila "enviando" de hace 31 minutos se reintenta con la misma clave; de ayer, queda fallida y no se envía`
  - `sin cupo queda pendiente, los recordatorios no se intentan y sale al día siguiente`
  - `una falla de la base en un gimnasio no detiene a los demás ni a los recordatorios`
  - la ficha del superadmin trae `ultimoAviso`
- [ ] **Step 2:** `pnpm --filter @corexa/api test:integracion avisos-corexa-gimnasios` → FAIL.
- [ ] **Step 3:** implementar. `puedePagarEnLinea` queda como `pagoCorexaEncendido` más `mensualidadPorCobrar`.
- [ ] **Step 4:** el mismo comando, `pago-corexa`, `job-recordatorios`, `recordatorios-cupo` y `plataforma` → PASS.
- [ ] **Step 5:** commit `feat: avisar a los gimnasios antes de que venza su mensualidad`.

### Task 4: Resumen de la mañana

**Files:** Create `recordatorios/fallas.ts`, `resumen.ts`, `apps/api/tests/unit/fallas-tarea.test.ts`, `apps/api/tests/integracion/gestion/avisos-corexa-resumen.test.ts`; Modify `recordatorios/ejecutar.ts`.

**Interfaces — Consumes:** `correoDeResumen`, `leerAjustesAvisos`, `ACCIONES_AUDITORIA.COBRO_EN_LINEA_RENOVACION_FALLIDA`. **Produces:**

```ts
export interface FallaTarea { evento: string; gimnasioId: string | null; error: string | null }
export const MAX_FALLAS = 50;
/** Envuelve `registrar`: los eventos `error_*` y `sin_cupo` quedan además en `fallas`, sin repetir. */
export function conFallas(registrar?: Registrar): { registrar: Registrar; fallas: FallaTarea[] };

/** Lanza si había algo que contar y el correo no se pudo enviar. */
export function enviarResumen(
  deps: { prisma: ClienteBD; canales: Canales; appUrl: string; ahora: Date },
  p: { ejecucionId: string; fallas: readonly FallaTarea[] },
): Promise<'enviado' | 'sin_novedades' | 'ya_enviado' | 'sin_direccion'>;
```

`ejecuciones_job.resumen` suma `fallas` (toda ejecución las guarda, también fuera de la ventana; las antiguas no las traen) y `resumenEnviado: boolean`. Es el último paso dentro de la ventana y, como el de los gimnasios, se omite sin `avisosCorexa`. Si lanza, `errores` suma 1: la ejecución queda `fallida`, el proceso termina con código 1 y la siguiente lo intenta de nuevo. Clave: `resumen-corexa-<ejecucionId>`.

Lee las ejecuciones de las últimas 48 horas. `desde` es el `terminadoEn` de la última con `resumenEnviado`, o hace 48 horas; si esa fue hoy, `ya_enviado`.

| Línea                                                                       | De dónde sale                                                                                   |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `Gimnasio Ejemplo avisó que transfirió $39.990.`                            | `avisos_pago_suscripcion` pendiente, por gimnasio activo                                        |
| `Gimnasio Ejemplo pidió el plan Pro.`                                       | `solicitudes_plan` pendiente                                                                    |
| `Gimnasio Ejemplo tiene un pago de $39.990 por revisar.`                    | `cobros_corexa` `por_revisar`                                                                   |
| `Falló la revisión de pagos en línea de Gimnasio Ejemplo (<tipo>).`         | `error_cobro*`                                                                                  |
| `Falló la revisión del cobro automático de Gimnasio Ejemplo (<tipo>).`      | `error_suscripcion*`                                                                            |
| `Falló la revisión del pago de COREXA de Gimnasio Ejemplo (<tipo>).`        | `error_pago_corexa`, `error_pagos_corexa`                                                       |
| `Falló el aviso de vencimiento a Gimnasio Ejemplo (<tipo>).`                | `error_aviso_corexa`, `error_avisos_corexa`                                                     |
| `Fallaron los recordatorios de Gimnasio Ejemplo (<tipo>).`                  | `error_recordatorio`, `error_gimnasio`                                                          |
| `Gimnasio Ejemplo: salieron recordatorios sin el botón de pago (<tipo>).`   | `error_enlace_pago`                                                                             |
| `Falló la tarea diaria (<tipo>).`                                           | Cualquier otro `error_*`, menos `error_resumen_corexa` (la falla de este mismo paso)             |
| `Se agotó el cupo de correos. Lo que faltaba sale después.`                 | `sin_cupo`                                                                                      |
| `Gimnasio Ejemplo: 3 recordatorios no salieron.`                            | `recordatorios` `fallido`, no reintentable, `actualizado_en > desde`                            |
| `El aviso de vencimiento a Gimnasio Ejemplo no salió.`                      | `avisos_corexa`, igual                                                                          |
| `Una ejecución de la tarea se cortó a la mitad.`                            | `fallida` con `resumen = {}`, después de `desde`                                                |
| `Mercado Pago retiró la autorización de Gimnasio Ejemplo.` (o `de COREXA.`) | Auditoría del gimnasio después de `desde`; `cuenta_corexa.renovacion_fallida_en > desde`        |

Una falla sin gimnasio omite esa parte de la línea. De las ejecuciones anteriores no se cuentan las `ErrorProveedorPagos`: esas solo si están en la actual.

- [ ] **Step 1: pruebas que fallan.**
  - unitaria de `conFallas`: junta solo esos eventos, no repite, corta en 50 y siempre llama al `registrar` original
  - `sin nada que contar no manda correo y termina completada`
  - `una transferencia avisada sale una vez al día aunque la tarea corra cinco veces, y de nuevo al día siguiente si sigue pendiente`
  - `una falla interna se cuenta una vez y no al día siguiente`
  - `una falla de Mercado Pago a las 8:00 que a las 9:00 ya no está no se cuenta; si sigue, sí`
  - `lo que falló antes de las 9:00 sale en el de las 9:00`; `si lo primero aparece a las 10:00, sale a las 10:00`
  - una ejecución cortada, 3 recordatorios con fallo definitivo y las dos autorizaciones perdidas aparecen; uno todavía reintentable, no
  - el correo no contiene nombre, RUT, teléfono ni correo del socio cuyo recordatorio falló
  - `sin dirección no manda nada y no falla`
  - `si el proveedor lo rechaza, la ejecución queda fallida, los recordatorios salieron igual y la siguiente lo manda`
- [ ] **Step 2:** `pnpm --filter @corexa/api test fallas-tarea` y `pnpm --filter @corexa/api test:integracion avisos-corexa-resumen` → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** los mismos comandos y `job-recordatorios`, `recordatorios-cupo`, `pago-corexa-avisos`, `avisos-corexa` → PASS.
- [ ] **Step 5:** commit `feat: resumen diario de fallas y pendientes para el superadmin`.

### Task 5: Alertas de la API

**Files:** Create `alertas-api.ts`, `apps/api/tests/unit/avisos-corexa-errores.test.ts`, `apps/api/tests/integracion/gestion/avisos-corexa-alertas.test.ts`; Modify `apps/api/src/plugins/errores.ts`, `app.ts`, `server.ts`, `plataforma/rutas.ts`, `textos.ts`.

**Interfaces — Consumes:** `leerAjustesAvisos`, `SegundoPlano`, `tipoDeError`. **Produces:**

```ts
export interface AlertasCorexa {
  /** Desde el manejo de errores: no espera ni lanza. */
  anotarError(falla: { metodo: string; ruta: string; tipo: string; solicitud: string }): void;
  /** Vuelve a leer la dirección. Si la base no responde, conserva la que tenía. */
  recargar(): Promise<void>;
  /** Avisa, una vez al día, si ninguna ejecución ha terminado en 26 horas. */
  revisarTarea(ahora: Date): Promise<void>;
  cerrar(): void; // suelta el temporizador
}
export function crearAlertas(deps: {
  prisma: ClienteBD; canales: Canales; segundoPlano: SegundoPlano; log: FastifyBaseLogger;
}): AlertasCorexa;
// textos.ts
export function correoDeErrores(d: { fallas: { metodo: string; ruta: string; tipo: string; veces: number }[]; solicitud: string; primero: boolean }): Correo;
export function correoDeTareaDetenida(ultima: Date | null): Correo;
// errores.ts
export function registrarManejoErrores(app: FastifyInstance, alErrorInterno?: (error: unknown, request: FastifyRequest) => void): void;
```

`construirApp` lo crea y lo deja en `app.alertasCorexa` (como `decorarSincronizacion`). Necesita `app.log`, así que el gancho que recibe `construirAppBase` es una función que lo busca al ocurrir el error. Solo cuentan los errores que hoy responden 500; `ruta` es `request.routeOptions.url` (`/v1/pagar/:codigo`), o `desconocida`. `server.ts` llama a `recargar` y `revisarTarea` al arrancar y cada hora; guardar los ajustes llama a `recargar`.

El primer error manda un correo y abre una hora que se cuenta por método, ruta y tipo. Al cumplirse (un `setTimeout` con `unref`), si hubo más sale otro correo y empieza otra hora; si no, se cierra. "Terminada" es una ejecución con `terminado_en`, `resumen` distinto de `{}` y estado distinto de `bloqueada`. Claves: `tarea-detenida-<AAAA-MM-DD>` y `errores-<uuid>`.

| Correo           | Asunto                                        | Texto                                                                                                               |
| ---------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Primer error     | `COREXA está dando errores`                   | `GET /v1/socios/:id`, el tipo, `Solicitud <id>` y `Búscala por ese número en los registros de la API, en Render.`   |
| Más en la hora   | `COREXA: 37 errores más en la última hora`    | hasta 10 líneas `GET /v1/socios/:id · <tipo> · 30 veces`                                                            |
| Tarea detenida   | `La tarea diaria de COREXA no está corriendo` | `No termina desde el 24-12-2026 a las 12:00. Mientras tanto no salen recordatorios ni avisos.`                      |

- [ ] **Step 1: pruebas que fallan.** Unitarias, con `vi.useFakeTimers()`: el primero avisa; 200 más en la hora no mandan nada y al cumplirse sale uno con los totales; una hora sin errores cierra, y el siguiente vuelve a avisar al instante; sin dirección no manda nada; si el correo falla, no lanza ni se reintenta. De integración:
  - una ruta que lanza responde el mismo 500 de hoy y manda un correo con método, patrón, tipo y número de solicitud; no contiene el código de la dirección ni el mensaje del error
  - un 400, un 404, un 429 y un `ErrorApp` 503 no mandan nada
  - `con la base caída el aviso sale igual`: `recargar` falla y conserva la dirección
  - al cambiar el correo en los ajustes, el siguiente error llega al nuevo
  - `revisarTarea`: terminada hace 25 horas, nada; hace 27, un correo aunque se llame tres veces ese día; una cortada o bloqueada no cuenta como terminada
- [ ] **Step 2:** `pnpm --filter @corexa/api test avisos-corexa-errores` y `pnpm --filter @corexa/api test:integracion avisos-corexa-alertas` → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** los mismos comandos y `pnpm --filter @corexa/api test` → PASS.
- [ ] **Step 5:** commit `feat: avisar al superadmin cuando la API falla o la tarea no corre`.

### Task 6: Pantallas

**Files:** Create `avisos-correo.tsx`, `lib/destino.ts`, `apps/admin/e2e/avisos-corexa.spec.ts`; Modify `(panel)/planes-comerciales/page.tsx`, `components/plataforma/tarjetas-detalle.tsx`, `(panel)/gimnasios/[id]/page.tsx`, `(panel)/layout.tsx`, `lib/navegacion.ts`, `lib/sesion.tsx`, `login/page.tsx`, `cambiar-password/page.tsx`, `aceptar-terminos/page.tsx`, `e2e/ajustar-suscripcion.ts` (un aviso enviado para la ficha).

**Interfaces — Consumes:** los ajustes y la muestra de la Task 2, `ultimoAviso` de la Task 3. **Produces:**

```ts
// lib/destino.ts, sobre sessionStorage; si el navegador no lo permite, no hace nada.
export function recordarDestino(ruta: string): void;
export function destinoRecordado(): string | null;
export function olvidarDestino(): void;
// lib/navegacion.ts: primero lo obligatorio (contraseña, términos); después el destino, solo si es
// una ruta exacta de MENU visible para el rol; si no, la de siempre.
export function rutaInicial(usuario: UsuarioSesion, destino?: string | null): string;
```

El layout del panel guarda la ruta al pasar de `cargando` a `anonimo`; si en esa visita hubo sesión, no. Las pantallas de entrada **leen sin borrar**, porque el ingreso redirige dos veces; borran el layout, cuando ya muestra una página con sesión, y `cerrarSesion`. Nada va en la dirección.

| Dónde               | Texto                                                                                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Título              | `Avisos por correo`                                                                                                                       |
| Interruptor         | `Avisar a los gimnasios cuando vence su mensualidad`, con `5 días antes y el día que vence. En prueba, 3 días antes.`                      |
| Campo               | `Correo para alertas`, con `Fallas del sistema y pagos que esperan tu respuesta.`                                                          |
| Botones             | `Guardar`; `Enviarme una muestra`, desactivado sin un correo guardado                                                                     |
| Al enviar           | `Te enviamos dos correos de muestra. Si no llegan, revisa la carpeta de spam.`                                                            |
| Ficha, último aviso | `Aviso de vencimiento enviado el 20-01-2027`, `Aviso de fin de la prueba enviado el 20-01-2027` o `Todavía no se le ha enviado ninguno`   |

- [ ] **Step 1: E2E que falla.**
  - el superadmin guarda el correo, enciende el interruptor, recarga y sigue así; pide la muestra y ve el mensaje; sin correo, el botón está desactivado
  - la ficha muestra el último aviso
  - sin sesión, `/suscripcion` pide entrar y el administrador llega a Mi suscripción
  - el mismo enlace con un staff termina en Inicio, sin error
  - quien cierra sesión en `/suscripcion` y vuelve a entrar llega a Inicio
  - con la contraseña temporal, después de cambiarla llega a la página pedida
  - a 375 px no hay desplazamiento horizontal
- [ ] **Step 2:** `pnpm --filter @corexa/admin exec playwright test avisos-corexa` → FAIL.
- [ ] **Step 3:** implementar con los componentes de `components/ui`.
- [ ] **Step 4:** ese archivo, `panel`, `suscripcion`, `plataforma`, `pagar-corexa`, `terminos`, `usuarios-roles`, `soporte` y `solicitudes` → PASS.
- [ ] **Step 5:** commit `feat: pantalla de los avisos de COREXA`.

### Task 7: Documentación y verificación final

**Files:** Modify `README.md` (sección **Avisos de COREXA**: qué sale y cuándo, encenderlos con los pasos de la §9 de la especificación, y qué no puede avisar sola), `CLAUDE.md` (solo Estado del proyecto), la especificación si algo quedó distinto.

- [ ] **Step 1:** escribir la documentación.
- [ ] **Step 2:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:integracion`, `pnpm db:drift`, E2E completo, `pnpm build` y `pnpm format:check` → todo en verde. Informar cantidades reales.
- [ ] **Step 3:** revisar la rama completa y corregir lo importante.
- [ ] **Step 4:** commit `docs: avisos de COREXA`. Pedir OK al usuario para subir la rama y abrir el PR.
