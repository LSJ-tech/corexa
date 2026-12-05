# Aprobaciones del administrador — Etapa 1 (cola, anular pago y autorizar ingreso)

> **Para quien ejecute:** usar superpowers:executing-plans (en esta sesión) o superpowers:subagent-driven-development. Los pasos usan casillas (`- [ ]`).

**Meta:** el entrenador puede _pedir_ anular un pago o autorizar un ingreso; un administrador o staff lo aprueba o rechaza desde una bandeja, y al aprobar el servidor ejecuta la acción real.

**Arquitectura:** una tabla `solicitudes_aprobacion` con RLS; un servicio `modules/solicitudes` que crea, lista y resuelve; al aprobar se llama a las **mismas funciones de servicio** que usan las rutas directas (`anularPago`, `registrarIngreso`), dentro de la misma transacción y con un `SAVEPOINT` para poder cerrar la solicitud como `no_aplicable` si la acción ya no corresponde. El panel agrega la bandeja `/solicitudes`, un contador en el menú y los botones "Pedir …" del entrenador.

**Tecnología:** la existente (Fastify + Zod + Prisma + PostgreSQL con RLS; Next.js). **Sin dependencias nuevas** en esta etapa (`web-push` llega en la etapa 2).

**Diseño aprobado:** `docs/superpowers/specs/2026-12-05-aprobaciones-y-avisos.md` (aprobado por el usuario el 2026-12-05; el rol recepción queda fuera).

## Alcance de este plan

Etapa 1 del diseño: cola + bandeja + contador (consulta cada 30 s) + **anular pago** + **autorizar ingreso**. Las etapas 2 (Web Push y correo), 3 (planes, precio especial, congelar, reactivar) y 4 (eliminar datos) tendrán su propio plan. Cada etapa se publica por separado.

## Restricciones globales

- Reglas del proyecto en `CLAUDE.md` (multi-tenant con RLS; el `gimnasio_id` sale del token; Zod en toda entrada; auditar; sin secretos en logs; español de Chile).
- La acción aprobada **no puede hacer más** que la ruta directa de hoy. Cero permisos directos nuevos para el entrenador.
- Vencimientos: **24 h** (anular pago) y **10 min** (autorizar ingreso). Constantes en `packages/shared`.
- Una sola solicitud pendiente por tipo y entidad.
- El solicitante nunca resuelve la propia (aunque algún día tenga el permiso).
- Convenciones: PowerShell con `cd C:\Python\corexa; fnm env --use-on-cd | Out-String | Invoke-Expression`; `pnpm --filter @corexa/shared build` y `prisma generate` antes de typecheck de API o admin; tests de integración con Docker y `$env:PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION='si'`; nunca dos suites de base a la vez; `pnpm format`; lint con `--max-warnings 0`; sin ternarios anidados; commits en español terminados en `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Enfoque de revisión (casos que ningún test del diseño cubre por sí solo)

1. Dos aprobadores resuelven a la vez: uno gana, el otro recibe 409 y la acción se ejecuta una sola vez.
2. Se pide anular un pago y, antes de aprobar, se registra otro posterior: queda `no_aplicable` con el motivo, sin cambios.
3. Se pide autorizar un ingreso y vence (10 min): aprobar responde 409 y no registra nada.
4. El solicitante pide dos veces lo mismo (doble clic): la segunda recibe 409, no crea otra fila.
5. Se pide algo sobre una entidad de otro gimnasio: 404, sin crear filas.
6. Se elimina después un socio con la Ley 21.719: el texto libre de sus solicitudes también se redacta.

---

## Tarea 1 — Permisos, esquemas y constantes compartidas

**Archivos:**
- Modificar: `packages/shared/src/permisos.ts`, `packages/shared/src/permisos.test.ts`, `packages/shared/src/auditoria.ts`, `packages/shared/src/index.ts` (si exporta por archivo)
- Crear: `packages/shared/src/esquemas/solicitudes.ts` (y su test)

**Interfaces — produce:**
- Permisos `solicitudes.crear` → `['entrenador']` y `solicitudes.resolver` → `['admin', 'staff']`.
- `TIPOS_SOLICITUD = ['anular_pago', 'autorizar_ingreso'] as const`; `ESTADOS_SOLICITUD = ['pendiente','aprobada','rechazada','vencida','no_aplicable'] as const`.
- `VENCIMIENTO_SOLICITUD_MINUTOS: Record<TipoSolicitud, number>` (`anular_pago: 1440`, `autorizar_ingreso: 10`).
- `PERMISO_DE_SOLICITUD: Record<TipoSolicitud, Permiso>` (`anular_pago → 'pagos.anular'`, `autorizar_ingreso → 'asistencia.autorizar'`).
- `esquemaCrearSolicitud`: unión discriminada por `tipo`: `{ tipo: 'anular_pago', pagoId: uuid, motivo }` (motivo = el de `esquemaAnularPago`) | `{ tipo: 'autorizar_ingreso', socioId: uuid, motivo }` (motivo = el de `esquemaAutorizacionIngreso`). Estrictos.
- `esquemaResolverSolicitud`: `{ decision: 'aprobar' }` | `{ decision: 'rechazar', motivo: 3–300 caracteres }`.
- `esquemaSolicitud` (respuesta): `id, tipo, estado, motivo, creadaEn, venceEn, solicitante: {id, nombre}, resolvio: {id, nombre} | null, resueltaEn | null, motivoRechazo | null, resultado | null, socio: {id, nombre, apellido} | null, pago: {monto, fechaPago, vencimientoAnterior} | null`; `esquemaListaSolicitudes = { solicitudes: [...] }`; `esquemaTotalSolicitudes = { total: number }`.
- Acciones de auditoría: `SOLICITUD_CREAR: 'solicitud.crear'`, `SOLICITUD_APROBAR: 'solicitud.aprobar'`, `SOLICITUD_RECHAZAR: 'solicitud.rechazar'`, `SOLICITUD_NO_APLICABLE: 'solicitud.no_aplicable'`.

- [ ] **Paso 1: tests que fallan.** En `permisos.test.ts` agrega las dos filas a `TABLA` (crear: solo entrenador; resolver: admin y staff). En `solicitudes.test.ts`: acepta cada forma válida, rechaza `tipo` desconocido, motivo corto y campos extra; `PERMISO_DE_SOLICITUD` apunta a permisos que existen; `autorizar_ingreso` vence antes que `anular_pago`.
- [ ] **Paso 2:** `pnpm --filter @corexa/shared test` → fallan por lo que falta.
- [ ] **Paso 3:** implementa lo de "Interfaces". Reutiliza los esquemas de motivo existentes, no los copies.
- [ ] **Paso 4:** `pnpm --filter @corexa/shared test` y `build` → pasan.
- [ ] **Paso 5:** commit "Define los permisos y esquemas de las solicitudes de aprobación".

## Tarea 2 — Tabla, RLS y modelo Prisma

**Archivos:**
- Crear: `apps/api/prisma/migrations/20261211000000_solicitudes_aprobacion/migration.sql`
- Modificar: `apps/api/prisma/schema.prisma`
- Test: `apps/api/tests/integracion/seguridad/solicitudes-rls.test.ts`

**Interfaces — produce:** tabla `solicitudes_aprobacion` y modelo `SolicitudAprobacion`.

Columnas: `id` (uuidv7), `gimnasio_id`, `tipo`, `estado` (por defecto `'pendiente'`), `entidad_id` (uuid del pago o del socio), `socio_id` (uuid, para mostrar), `motivo`, `solicitante_id`, `creado_en`, `expira_en`, `resuelta_por` (nulo), `resuelta_en` (nulo), `motivo_rechazo` (nulo), `resultado` (texto, nulo; razón de un `no_aplicable`).

- `CHECK` sobre `tipo` y `estado`; `CHECK` de coherencia: `estado = 'pendiente'` ⇔ `resuelta_en IS NULL`.
- FK a `gimnasios`, y a `usuarios` en `solicitante_id` y `resuelta_por`, todas `RESTRICT/RESTRICT`.
- **`entidad_id` y `socio_id` sin FK**, a propósito: la eliminación de datos de un socio (Ley 21.719) borra la fila del socio y una FK la bloquearía. Dejar el motivo escrito en un comentario de la migración.
- Índice único parcial `(gimnasio_id, tipo, entidad_id) WHERE estado = 'pendiente'`; índice `(gimnasio_id, estado, creado_en DESC)`.
- RLS habilitada, política `FOR ALL` con `USING` y `WITH CHECK` por `app_gimnasio_id()`; `GRANT SELECT, INSERT` y `GRANT UPDATE (estado, resuelta_por, resuelta_en, motivo_rechazo, resultado)` a `corexa_aplicacion`. Sin `DELETE`.

- [ ] **Paso 1: test que falla** (`solicitudes-rls.test.ts`, con `conectarComoApp` y `conectarComoMigrador`): el gimnasio A no ve, no inserta ni actualiza solicitudes del B; sin contexto no se ve nada; un `UPDATE` de `tipo` o `solicitante_id` es rechazado por permisos de columna; dos pendientes del mismo tipo y entidad chocan por el índice; una resuelta no choca con una nueva pendiente.
- [ ] **Paso 2:** escribe la migración y el modelo; `pnpm --filter @corexa/api exec prisma generate`.
- [ ] **Paso 3:** corre el test; luego `pnpm db:drift` sin diferencias.
- [ ] **Paso 4:** commit "Agrega la tabla de solicitudes de aprobación con RLS".

## Tarea 3 — Servicio: crear, listar y contar

**Archivos:**
- Crear: `apps/api/src/modules/solicitudes/servicio.ts`
- Test: `apps/api/tests/integracion/gestion/solicitudes-servicio.test.ts`

**Interfaces — consume:** `enContexto`, `registrarAuditoria`, `bloqueaIngreso` (`modules/asistencia/servicio.ts`), esquemas de la tarea 1.
**Produce:**
- `crearSolicitud(tx: ClienteTx, p: { gimnasioId: string; usuarioId: string; datos: CrearSolicitud; ahora: Date }): Promise<Solicitud>`
- `listarSolicitudes(tx, p: { usuarioId: string; veTodas: boolean; estado: 'pendientes' | 'resueltas'; ahora: Date }): Promise<Solicitud[]>`
- `contarPendientes(tx, ahora: Date): Promise<number>`

Reglas:
- `anular_pago`: el pago debe existir en el gimnasio y no estar anulado (404 / 409 si no). Se guarda `entidad_id = pagoId` y el `socio_id` de su membresía. Aquí **no** se revalida si es el último pago: eso se decide al aprobar.
- `autorizar_ingreso`: el socio debe existir y no estar eliminado (404); **el gimnasio debe tener el bloqueo encendido**, si no, 409 "No hace falta autorización: este gimnasio no bloquea ingresos". `entidad_id = socio_id = socioId`.
- Antes de insertar, marca como `vencida` las pendientes vencidas del mismo `(tipo, entidad_id)`; después inserta. Si choca con el índice único, 409 "Ya hay una solicitud pendiente para esto".
- `expira_en = ahora + VENCIMIENTO_SOLICITUD_MINUTOS[tipo]`.
- Estado efectivo: una fila `pendiente` con `expira_en <= ahora` se devuelve como `vencida`; no cuenta en `contarPendientes`.
- `listarSolicitudes` une con `socios` (nombre y apellido) y, para `anular_pago`, con `pagos` (`monto`, `fecha_pago`, `vencimiento_anterior`) leyendo los datos **actuales**. Si el socio ya no existe, `socio` es `null`. `veTodas = false` limita a `solicitante_id = usuarioId`. Orden: pendientes por `creado_en` ascendente; resueltas por `resuelta_en` descendente, máximo 50.
- Auditoría `solicitud.crear` con `{ tipo, entidadId }`; **sin** el motivo en el registro (texto libre).

- [ ] **Paso 1: tests que fallan** con los casos de arriba más: el entrenador de otro gimnasio no ve la solicitud; el entrenador ve solo las propias; el solicitante repetido recibe 409; la vencida no cuenta y permite crear otra del mismo tipo y entidad; `autorizar_ingreso` con bloqueo apagado es 409.
- [ ] **Paso 2:** corre y verifica que fallen por la razón correcta.
- [ ] **Paso 3:** implementa el servicio.
- [ ] **Paso 4:** corre el archivo; pasan.
- [ ] **Paso 5:** commit "Crea y lista solicitudes de aprobación".

## Tarea 4 — Compartir la lógica del ingreso manual (sin cambiar comportamiento)

**Archivos:**
- Modificar: `apps/api/src/modules/asistencia/rutas.ts` (líneas 89–124), `apps/api/src/modules/asistencia/servicio.ts`
- Modificar: `apps/api/src/modules/pagos/servicio.ts` (`anularPago`)

**Interfaces — produce:**
- `registrarIngresoDePanel(tx, p: { gimnasioId; socioId; usuarioId; confirmarInactivo: boolean; autorizacion?: { motivo: string }; solicitadoPorId?: string; ahora: Date }): Promise<{ asistencia; repetido; autorizado }>`: contiene todo lo que hoy hace el cuerpo de la ruta (leer el socio, `bloqueaIngreso`, `socioInactivo`, `registrarIngresoManual`, auditoría). La ruta pasa a llamarla.
- `anularPago` acepta `solicitadoPorId?: string` y lo agrega a los `datos` de su auditoría.

- [ ] **Paso 1:** corre las suites de asistencia y pagos de hoy y anota que pasan (línea base).
- [ ] **Paso 2:** extrae la función y haz que la ruta la use; agrega `solicitadoPorId` (opcional, sin efecto si falta).
- [ ] **Paso 3:** las mismas suites siguen en verde, sin tocar sus tests.
- [ ] **Paso 4:** commit "Extrae el registro de ingreso del panel para reutilizarlo".

## Tarea 5 — Resolver solicitudes y rutas

**Archivos:**
- Modificar: `apps/api/src/modules/solicitudes/servicio.ts`
- Crear: `apps/api/src/modules/solicitudes/rutas.ts`
- Modificar: `apps/api/src/app.ts` (registrar con prefijo `/v1/solicitudes`)
- Test: `apps/api/tests/integracion/gestion/solicitudes-resolver.test.ts`

**Interfaces — produce:**
- `resolverSolicitud(tx, p: { id: string; gimnasioId: string; usuarioId: string; rol: Rol; decision: ResolverSolicitud; ahora: Date }): Promise<Solicitud>`
- `rutasSolicitudes(prisma: ClienteBD)` con:
  - `POST /` (`solicitudes.crear`) → 201 con la solicitud.
  - `GET /?estado=pendientes|resueltas` (`solicitudes.crear` **o** `solicitudes.resolver`): quien tiene `resolver` ve todas las del gimnasio; el resto, solo las suyas.
  - `GET /pendientes/total` (`solicitudes.resolver`) → `{ total }`.
  - `POST /:id/resolver` (`solicitudes.resolver`).

Reglas de `resolverSolicitud`:
1. `SELECT … FOR UPDATE` de la fila (con RLS). Si no existe: 404.
2. Si no está `pendiente`: 409 "Ya la resolvió <nombre> el <fecha>". Si está pendiente pero vencida: se marca `vencida` y 409 "Esta solicitud venció".
3. Si `solicitante_id = usuarioId`: 403 "No puedes resolver tu propia solicitud".
4. Exige `tienePermiso(rol, PERMISO_DE_SOLICITUD[tipo])`; si no, 403.
5. **Rechazar:** estado `rechazada`, `motivo_rechazo`, `resuelta_por`, `resuelta_en`; auditoría `solicitud.rechazar` (sin el motivo escrito).
6. **Aprobar:** crea un `SAVEPOINT`, ejecuta la acción y la libera. Si la acción lanza un `ErrorApp` de 404 o 409, hace `ROLLBACK TO SAVEPOINT`, deja la solicitud `no_aplicable` con `resultado = mensaje del error`, audita `solicitud.no_aplicable` y **devuelve la solicitud (200)** para que el cambio de estado se confirme. Cualquier otro error se propaga y revierte todo.
   - `anular_pago` → `anularPago(tx, { pagoId: entidad_id, usuarioId: aprobador, gimnasioId, motivo: <el de la solicitud>, solicitadoPorId })`.
   - `autorizar_ingreso` → `registrarIngresoDePanel(tx, { socioId, usuarioId: aprobador, confirmarInactivo: true, autorizacion: { motivo }, solicitadoPorId, ahora })`. El ingreso queda registrado **al aprobar** y a nombre del aprobador.
   - Éxito → estado `aprobada`; auditoría `solicitud.aprobar` con `{ tipo, entidadId, solicitadoPorId }`.
7. Las rutas de la etapa usan `contextoDe(identidadDe(request))`; rechazan al superadmin sin gimnasio.

- [ ] **Paso 1: tests que fallan** (casos de "Enfoque de revisión" 1–5 más): entrenador pide anular pago → admin aprueba → el pago queda anulado, el vencimiento vuelve y la auditoría de `pago.anular` lleva `solicitadoPorId`; staff también aprueba; entrenador **no** puede llamar a `/v1/pagos/:id/anular` (sigue 403); entrenador no resuelve (403); el solicitante no resuelve la propia; rechazar guarda el motivo y el entrenador lo ve en su lista; ingreso aprobado registra la asistencia con `registrado_por` del aprobador y marca `autorizado`; ingreso vencido da 409 y no registra; dos aprobaciones simultáneas con `Promise.all` dejan exactamente una asistencia o un pago anulado; el pago ya no es el último → `no_aplicable` con el mensaje de hoy ("Primero anula el pago del …") y sin cambios en `pagos`.
- [ ] **Paso 2:** corre; deben fallar.
- [ ] **Paso 3:** implementa el servicio y las rutas; registra en `app.ts`.
- [ ] **Paso 4:** corre el archivo y luego `pnpm --filter @corexa/api test` (unitarios) y las suites de pagos y asistencia.
- [ ] **Paso 5:** commit "Permite aprobar y rechazar solicitudes del entrenador".

## Tarea 6 — La eliminación de datos de un socio también redacta sus solicitudes

**Archivos:**
- Crear: `apps/api/prisma/migrations/20261211000001_solicitudes_en_eliminacion_de_datos/migration.sql` (reemplaza `eliminar_datos_socio` y, si hace falta, `restaurar_socio`)
- Test: ampliar `apps/api/tests/integracion/gestion/eliminar-datos-socio*.test.ts` (el que ya existe)

Leer primero `20261207000000_eliminar_datos_socio/migration.sql` líneas 73–230 y 259–325. `_socio_redactar` ya registra qué texto reemplazó para poder restaurarlo; las solicitudes se tratan igual que `pagos.motivo_anulacion`: se redactan `motivo` y `motivo_rechazo` de las solicitudes cuyo `socio_id` sea el del socio, con `'(eliminado)'`, y `restaurar_socio` las devuelve. Verificar que la UPDATE columnar de la función (SECURITY DEFINER) no choque con los permisos de columna.

- [ ] **Paso 1: test que falla:** crear una solicitud con un motivo que contenga un nombre; eliminar los datos del socio; el motivo queda `(eliminado)`; restaurar lo devuelve.
- [ ] **Paso 2:** migración; **Paso 3:** test en verde y `db:drift` sin diferencias.
- [ ] **Paso 4:** commit "Redacta las solicitudes al eliminar los datos de un socio".

## Tarea 7 — Panel: bandeja, contador y menú

**Archivos:**
- Modificar: `apps/admin/src/lib/navegacion.ts` (la entrada acepta uno o varios permisos), `apps/admin/src/components/menu-lateral.tsx` (los contadores pasan de la propiedad `morosos` a un mapa `contadores: Record<ruta, { cantidad; descripcion }>`), `apps/admin/src/app/(panel)/layout.tsx`
- Crear: `apps/admin/src/lib/usar-total-solicitudes.ts` (como `usar-total-morosos.ts`: consulta al cargar, cada 30 s y al volver a la pestaña), `apps/admin/src/app/(panel)/solicitudes/page.tsx`, componentes en `apps/admin/src/components/solicitudes/`

Comportamiento:
- Entrada de menú "Solicitudes" (grupo Gestión), visible con `solicitudes.crear` o `solicitudes.resolver`. El contador (rojo, como el de Morosos) solo para quien resuelve; descripción accesible "N por aprobar".
- Quien resuelve ve las pendientes con el resumen por tipo ("Anular pago de $25.000 del 03-12-2026 de María P. — el vencimiento volverá al 03-11-2026"; "Autorizar el ingreso de María P."), quién pidió, el motivo y cuánto falta para que venza; botones **Aprobar** y **Rechazar** (este abre un diálogo con motivo). Después de resolver, la fila muestra el resultado, incluido un `no_aplicable` con su razón en un aviso.
- Pestaña "Resueltas" con las últimas 50.
- El entrenador ve "Mis solicitudes" con el estado de cada una y el motivo del rechazo.
- Estados de carga, vacío y error como el resto del panel; mobile-first; ningún texto del aviso sobrescribe el motivo escrito (se muestra como texto, nunca como HTML).

- [ ] **Paso 1:** E2E mínimo que falla (se completa en la tarea 9): el administrador abre `/solicitudes` y ve el estado vacío.
- [ ] **Paso 2:** implementa; `pnpm --filter @corexa/admin lint` y `typecheck`.
- [ ] **Paso 3:** commit "Agrega la bandeja de solicitudes y su contador al panel".

## Tarea 8 — Panel: los botones "Pedir …" del entrenador

**Archivos:**
- Modificar: `apps/admin/src/components/pagos/dialogo-anular-pago.tsx` (prop `modo: 'anular' | 'pedir'`), `apps/admin/src/components/pagos/historial-pagos.tsx`, `apps/admin/src/app/(panel)/socios/[id]/page.tsx`, `apps/admin/src/components/socios/asistencia-socio.tsx` (`FormularioNoHabilitado`)

Comportamiento:
- `puedePedirAnular = tienePermiso(rol, 'solicitudes.crear')`. En el historial, sobre el mismo pago que hoy permite anular, el entrenador ve **"Pedir anulación"**; el diálogo se titula "¿Pedir que se anule este pago?" y su botón dice "Pedir aprobación"; envía `POST /v1/solicitudes` con `{ tipo: 'anular_pago', pagoId, motivo }`; al terminar muestra un aviso "Pedimos la aprobación al administrador" y no cambia la ficha.
- En `FormularioNoHabilitado`: quien tiene `solicitudes.crear` ve el campo de motivo y **"Pedir autorización"** (en lugar de "Entendido"), que envía `{ tipo: 'autorizar_ingreso', socioId, motivo }`. Los errores 409 (ya hay una pendiente) se muestran con el mensaje de la API.
- Resultado incierto (sin respuesta): mismo cuidado que ya tiene el diálogo de anular (no reintentar a ciegas; mandar a revisar "Mis solicitudes").

- [ ] **Paso 1:** implementa; `lint` y `typecheck`.
- [ ] **Paso 2:** commit "El entrenador puede pedir anular un pago o autorizar un ingreso".

## Tarea 9 — E2E, documentación y verificación final

**Archivos:**
- Crear: `apps/admin/e2e/solicitudes.spec.ts` (seguir el estilo de `usuarios-roles.spec.ts`)
- Modificar: `README.md` (sección "Roles del gimnasio": cómo funcionan las solicitudes), `CLAUDE.md` (solo "Estado del proyecto"; la tabla de §7 se actualiza solo si el usuario lo pide)

E2E (escritorio y celular): (1) el entrenador pide anular un pago desde la ficha; el administrador entra, ve el contador "1", aprueba y la ficha muestra el pago anulado; (2) el entrenador pide autorizar un ingreso de un socio con deuda (bloqueo encendido); el administrador rechaza con motivo y el entrenador lo ve en "Mis solicitudes".

- [ ] **Paso 1:** escribe los E2E y verifica que fallen sin la implementación (ya existe: deben pasar ahora).
- [ ] **Paso 2: verificación completa:** `pnpm format`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, unitarios, **integración completa** (una sola suite de base a la vez), E2E y `pnpm db:drift`.
- [ ] **Paso 3:** actualiza README y "Estado del proyecto".
- [ ] **Paso 4:** revisión final de la rama con un revisor fresco y, solo si es limpia, PR, CI y SonarCloud en verde, merge a `main` (producción) y comprobación del despliegue (migraciones aplicadas, sin errores, `salud` 200).

## Decisiones tomadas al planificar (para que el usuario las revise)

1. **Sin auditoría de "vencida":** el vencimiento se calcula al leer; no es un evento con autor. El diseño listaba `solicitud.vencer`; aquí queda como estado, sin registro propio.
2. **Autorizar ingreso exige el bloqueo encendido.** Con el bloqueo apagado el entrenador ya puede registrar el ingreso él mismo, así que la solicitud no tendría sentido.
3. **El pago a anular no se revalida al pedir** (solo que exista y no esté anulado): si ya no es el último, el administrador lo ve al aprobar como `no_aplicable`.
4. **Los textos libres** de las solicitudes se redactan al eliminar los datos de un socio, igual que los de pagos.
