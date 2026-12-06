# Aprobaciones — Etapa 2 (avisos al celular: Web Push y correo de respaldo)

> **Para quien ejecute:** usar superpowers:executing-plans (en esta sesión) o superpowers:subagent-driven-development. Los pasos usan casillas (`- [ ]`).

**Meta:** quien aprueba (administrador y staff) se entera en segundos de que hay una solicitud nueva, con el celular bloqueado, sin que el aviso muestre un nombre, un monto ni un RUT.

**Arquitectura:** una tabla `suscripciones_push` (un aparato = una fila, con RLS por gimnasio); un canal de push detrás de una interfaz (`CanalPush`, con versión simulada para los tests, igual que el correo y WhatsApp); un notificador que corre **después** de guardar la solicitud, en segundo plano, y nunca la bloquea; el panel agrega un service worker mínimo (`/sw.js`, sin caché), la tarjeta "Avisos en este celular" en la bandeja y la baja del aparato al cerrar sesión. Quien no activó ningún aparato recibe un correo genérico, salvo en las solicitudes de ingreso.

**Tecnología:** la existente más `web-push` (dependencia **aprobada** con el diseño, 2026-12-05) y `@types/web-push`.

**Diseño aprobado:** `docs/superpowers/specs/2026-12-05-aprobaciones-y-avisos.md`, sección "Avisos al celular". Etapa 1 ya está en producción (PR #22).

## Alcance de este plan

Etapa 2 del diseño: Web Push + correo de respaldo. No incluye WhatsApp, avisos a socios, ni retirar avisos a distancia (en iPhone cada push debe mostrar una notificación; quien toque un aviso ya resuelto verá la solicitud como resuelta en la bandeja).

## Decisiones tomadas al planificar (revisables)

1. **Sin DELETE para la aplicación** (invariante del proyecto): "borrar" una suscripción es marcarla `activa = false`. Se vuelve a activar si el mismo aparato se registra otra vez. El diseño decía "se borra"; el efecto es el mismo.
2. **Unicidad por `(gimnasio_id, endpoint)`**: si otra persona entra en el mismo aparato, la fila pasa a su `usuario_id`. La aplicación no puede cambiar `gimnasio_id`, así que dos gimnasios en el mismo navegador tendrían dos filas; al cerrar sesión se da de baja la del gimnasio de esa sesión. Riesgo residual aceptado: un aviso genérico ("Hay una solicitud por aprobar") a un aparato compartido entre gimnasios si alguien no cerró sesión.
3. **SSRF:** el servidor hace una petición HTTPS a la dirección que entrega el navegador. Solo se aceptan los servicios de push conocidos (`fcm.googleapis.com`, `*.push.apple.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com`); cualquier otro `endpoint` se rechaza con 400, en el esquema Zod compartido.
4. **La clave pública VAPID la entrega la API** (`GET /v1/avisos/clave`), no una variable `NEXT_PUBLIC_` del panel: así no hay dos lugares que puedan quedar desalineados.
5. **Modo del canal:** `PUSH_MODO` = `fake` (desarrollo y tests), `real` o `apagado`; por defecto `apagado` en producción. Con `apagado` el panel dice que los avisos no están disponibles y **el correo de respaldo sí sale** (para eso está). No se toca `render.yaml` (un cambio ahí se sincroniza al tiro): las variables se cargan en el panel de Render.
6. **Texto fijo**, sin datos: título "COREXA Gym", cuerpo "Hay una solicitud por aprobar", `tag` único para que varios avisos se junten en uno, y al tocarlo abre `/solicitudes`. Para el ingreso, urgencia alta y vigencia de 10 minutos; para el resto, normal y 24 horas.
7. **Quién recibe:** usuarios activos del gimnasio, que no sean quien pidió ni el acceso de soporte, cuyo rol tenga `solicitudes.resolver` **y** el permiso de esa acción (`PERMISO_DE_SOLICITUD`). Hoy: administrador y staff.
8. **Correo de respaldo:** solo a quien no tiene **ningún** aparato activo, solo para anular pago, respetando `CORREO_SOLO_A`. Texto genérico y un enlace a `/solicitudes`. Sin límite por persona (las solicitudes ya están acotadas a una pendiente por pago).
9. **Probar en CI el push real a un iPhone no es posible.** Se cubre con el canal simulado y una prueba manual con el teléfono del administrador de Cosmos (lista al final).

## Restricciones globales

- Reglas del proyecto en `CLAUDE.md` (multi-tenant con RLS; `gimnasio_id` del token; Zod en toda entrada; sin secretos en logs ni en el chat; español de Chile). La clave privada VAPID solo vive en la variable de entorno de la API; nunca en el repo, en logs ni en el panel.
- Un push caído **no** impide crear ni resolver una solicitud: el notificador atrapa todo error y solo registra el tipo del error (sin endpoint, sin claves).
- El `endpoint` y las claves de un aparato no salen de la API en ninguna respuesta.
- `packages/shared` no depende de nada de Node.
- Convenciones: PowerShell con `cd C:\Python\corexa; fnm env --use-on-cd | Out-String | Invoke-Expression`; `pnpm --filter @corexa/shared build` y `prisma generate` antes de typecheck de API o admin; integración con Docker, `$env:PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION='si'` y `cd apps/api; pnpm exec vitest run --config vitest.integracion.config.ts <archivo>`; nunca dos suites de base a la vez (los E2E también usan `corexa_test`); `pnpm format`; lint `--max-warnings 0`; sin ternarios anidados; commits en español con `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; el panel tiene `apps/admin/AGENTS.md`: leer `node_modules/next/dist/docs/` antes de escribir código de Next.js nuevo (aquí solo un archivo estático y una regla de cabeceras).

## Enfoque de revisión (casos que ningún test del diseño cubre por sí solo)

1. Un `endpoint` que apunta a una dirección interna o a un host que no es un servicio de push: 400, y el servidor jamás le hace una petición.
2. El servicio de push responde 404 o 410: la suscripción queda inactiva y no se vuelve a intentar; otra respuesta de error no la desactiva.
3. Dos personas usan el mismo aparato (mismo `endpoint`): el aviso llega solo a la última que lo activó, y nunca dos veces al mismo aparato.
4. Un usuario desactivado, o con un rol que ya no aprueba, no recibe avisos aunque su aparato siga activo.
5. El aviso y el correo no contienen nombre, monto, RUT ni motivo: un test arma el texto desde datos con esos valores y comprueba que no aparecen.
6. Con `PUSH_MODO=apagado` crear la solicitud sigue funcionando y el correo de respaldo sale a los que corresponde.
7. El administrador cierra sesión: su aparato queda inactivo; si no hay red al salir, igual sale.

---

## Tarea 1 — Dependencia, configuración y canal de push

**Archivos:**
- Modificar: `apps/api/package.json`, `pnpm-lock.yaml` (`web-push`, `@types/web-push`), `apps/api/src/config/env.ts`, `apps/api/src/modules/mensajeria/fabrica.ts`, `.env.example`, `apps/api/scripts/` (nuevo `claves-push.ts`) y su script `push:claves` en `apps/api/package.json`
- Crear: `apps/api/src/modules/avisos/canal-push.ts`, `apps/api/src/modules/avisos/push-fake.ts`, `apps/api/src/modules/avisos/push-web.ts`
- Tests: `apps/api/src/config/env.test.ts` (o el archivo de test de config existente), `apps/api/src/modules/avisos/push-web.test.ts`

**Interfaces que produce:**
- Config: `PUSH_MODO: 'fake' | 'real' | 'apagado'` (por defecto `fake`; `apagado` si `NODE_ENV=production`); `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_CONTACTO` (`mailto:` o `https://`), los tres obligatorios con `PUSH_MODO=real`; en tests nunca `real`.
- `interface DestinoPush { endpoint: string; p256dh: string; auth: string }`
- `interface AvisoPush { titulo: string; cuerpo: string; ruta: string; etiqueta: string }`
- `interface OpcionesPush { vigenciaSegundos: number; urgencia: 'normal' | 'high' }`
- `type ResultadoPush = { ok: true } | { ok: false; caducada: boolean; error: string }` (`caducada` = el servicio respondió 404 o 410)
- `interface CanalPush { readonly modo: 'fake' | 'real' | 'apagado'; readonly clavePublica: string | null; enviar(destino: DestinoPush, aviso: AvisoPush, opciones: OpcionesPush): Promise<ResultadoPush> }` — no lanza: las fallas vuelven en el resultado.
- `class CanalPushFake implements CanalPush` con `enviados: { destino; aviso; opciones }[]` y `programarFallo(f: { caducada: boolean; error: string }, veces?: number)`.
- `crearCanalPush(config): CanalPush` y `Canales.push: CanalPush` (se agrega a `crearCanales`; `apagado` devuelve un canal con `clavePublica: null` cuyo `enviar` responde `{ ok: false, caducada: false, error: 'apagado' }`).

- [ ] **Paso 1 (pruebas primero):** tests de configuración: `real` sin las tres variables falla nombrando la que falta; `real` con `NODE_ENV=test` falla; sin definir, el modo es `fake` en desarrollo y `apagado` en producción; `VAPID_CONTACTO` sin `mailto:`/`https:` falla. Test de `push-web.ts` con la librería simulada (sin red): 201 → `ok`; 404 y 410 → `caducada: true`; 500 → `caducada: false`; el `error` devuelto contiene solo el código de estado, nunca el endpoint ni las claves.
- [ ] **Paso 2:** `pnpm --filter @corexa/api add web-push` y `add -D @types/web-push`; implementar config, los tres archivos del canal y `Canales.push`. `push-web.ts` llama a `webpush.sendNotification(sub, JSON.stringify(aviso), { vapidDetails, TTL: vigenciaSegundos, urgency: urgencia, topic: etiqueta, timeout: 10_000 })` y traduce `WebPushError.statusCode`.
- [ ] **Paso 3:** script `push:claves` que imprime un par VAPID (`webpush.generateVAPIDKeys()`) con la instrucción de copiarlo al panel de Render; no guarda nada en disco. Documentar las variables nuevas en `.env.example` (sin valores).
- [ ] **Paso 4:** corregir los tests existentes que construyen `Canales` a mano (agregar el `CanalPushFake`) y correr `pnpm --filter @corexa/api typecheck`, lint y los unitarios. Commit.

## Tarea 2 — Esquemas compartidos y tabla `suscripciones_push`

**Archivos:**
- Crear: `packages/shared/src/esquemas/avisos.ts` y `avisos.test.ts`; `apps/api/prisma/migrations/20261212000000_suscripciones_push/migration.sql`
- Modificar: `packages/shared/src/index.ts`, `apps/api/prisma/schema.prisma` (modelo `SuscripcionPush`, relaciones en `Gimnasio` y `Usuario`), `apps/api/tests/integracion/seguridad/invariantes.test.ts` (agregar la tabla al inventario y subir de 17 a 18 el conteo de `gimnasio_id`)
- Crear: `apps/api/tests/integracion/seguridad/suscripciones-push-rls.test.ts`
- Modificar: `apps/api/prisma/seed/sembrar.ts` (borrar `suscripcionPush` **antes** de usuarios y gimnasios: llaves RESTRICT)

**Interfaces que produce (shared):**
- `HOSTS_PUSH` y `esEndpointDePush(valor: string): boolean` (https, sin credenciales ni puerto raro, host en la lista de la decisión 3).
- `esquemaSuscripcionPush = z.strictObject({ endpoint: z.url().max(2048).refine(esEndpointDePush), claves: z.strictObject({ p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/), auth: z.string().regex(/^[A-Za-z0-9_-]{16,32}$/) }), aparato: z.string().trim().max(80).optional() })`
- `esquemaBajaPush = z.strictObject({ endpoint: z.string().max(2048) })` (la baja no valida el host: debe poder bajar cualquier cosa propia).
- `esquemaClavePush = z.object({ disponible: z.boolean(), clave: z.string().nullable() })`
- `AVISO_SOLICITUD = { titulo: 'COREXA Gym', cuerpo: 'Hay una solicitud por aprobar', ruta: '/solicitudes', etiqueta: 'solicitudes' } as const`

**Tabla:** `id uuidv7`, `gimnasio_id`, `usuario_id` (llaves RESTRICT), `endpoint varchar(2048)`, `p256dh varchar(100)`, `auth varchar(32)`, `aparato varchar(80)`, `activa boolean default true`, `creada_en`, `actualizada_en`; único `(gimnasio_id, endpoint)`; índice `(gimnasio_id, activa)`; RLS `FOR ALL` con `USING` y `WITH CHECK` por gimnasio; `GRANT SELECT, INSERT` y `UPDATE (usuario_id, p256dh, auth, aparato, activa, actualizada_en)`; **sin DELETE** y sin poder cambiar `gimnasio_id`.

- [ ] **Paso 1 (pruebas primero):** test de shared: acepta un `endpoint` de FCM, de Apple (`web.push.apple.com`) y de Mozilla; rechaza `http://`, `https://localhost/x`, `https://127.0.0.1/x`, `https://169.254.169.254/x`, `https://fcm.googleapis.com.malo.com/x`, y uno con usuario o contraseña; las claves con caracteres fuera de base64url se rechazan; un campo de más se rechaza. Test de RLS (patrón de `solicitudes-rls.test.ts`): sin contexto no se ve nada; otro gimnasio no ve ni inserta; no se puede actualizar `gimnasio_id`; no hay DELETE; insertar con `usuario_id` de otro gimnasio falla.
- [ ] **Paso 2:** esquemas, migración, modelo Prisma y `prisma generate`; `pnpm db:drift` sin diferencias; actualizar `invariantes.test.ts` y el seed.
- [ ] **Paso 3:** shared 100 % verde, `prisma migrate` aplicada a `corexa_test` (consentimiento de la sesión), y los tests de RLS e invariantes en verde. Commit.

## Tarea 3 — Registrar, dar de baja y la clave pública

**Archivos:**
- Crear: `apps/api/src/modules/avisos/servicio.ts`, `apps/api/src/modules/avisos/rutas.ts`
- Modificar: `apps/api/src/app.ts` (registrar `rutasAvisos(prisma, canales)` en `/v1/avisos`), `apps/api/src/modules/usuarios/rutas.ts` (al desactivar, `desactivarAvisosDeUsuario` dentro de la misma transacción), `packages/shared/src/auditoria.ts` si se decide auditar (ver Paso 1)
- Tests: `apps/api/tests/integracion/gestion/avisos-suscripcion.test.ts`

**Interfaces que produce:**
- `registrarSuscripcion(tx, { gimnasioId, usuarioId, datos: SuscripcionPush, ahora }): Promise<void>` — inserta o, si ya existe `(gimnasio, endpoint)`, reasigna `usuario_id`, claves y `aparato` y la deja `activa`.
- `darDeBajaSuscripcion(tx, { usuarioId, endpoint }): Promise<void>` — solo marca las **propias** (si el `endpoint` es de otro usuario, no hace nada y no revela que existe).
- `desactivarAvisosDeUsuario(tx, usuarioId): Promise<void>`.
- Rutas: `GET /clave` → `{ disponible, clave }` (permiso `solicitudes.resolver`); `POST /suscripcion` → 204 (permiso `solicitudes.resolver`; si `PUSH_MODO=apagado` responde 409 "Los avisos no están disponibles"); `POST /suscripcion/baja` → 204 (cualquier usuario con sesión: solo afecta lo propio).

- [ ] **Paso 1 (pruebas primero):** el administrador y el staff registran un aparato (201→204) y queda activo; el entrenador recibe 403 al registrar y al pedir la clave; registrar dos veces el mismo `endpoint` deja una sola fila; otro usuario del mismo gimnasio con el mismo `endpoint` se la lleva (el anterior queda sin esa fila activa); un `endpoint` de host no permitido da 400 y no inserta; la baja de un `endpoint` ajeno da 204 y no cambia nada; desactivar al usuario (PATCH `activo:false`) deja sus aparatos inactivos; `GET /clave` con `PUSH_MODO=fake` devuelve la clave de prueba y con `apagado` devuelve `disponible: false`; ninguna respuesta incluye `endpoint` ni claves; un admin de otro gimnasio no puede dar de baja los aparatos de este. Decisión de auditoría: **no** se audita alta ni baja de aparatos (no es una acción sobre datos del negocio); queda anotado en el ledger.
- [ ] **Paso 2:** implementar servicio, rutas y el cableado; lint, typecheck y la integración de este archivo. Commit.

## Tarea 4 — Notificador: push + correo de respaldo

**Archivos:**
- Crear: `apps/api/src/modules/avisos/notificar.ts`, `apps/api/src/modules/avisos/texto-correo.ts`
- Modificar: `apps/api/src/modules/solicitudes/rutas.ts` (recibe `canales`, `segundoPlano` y `config`; tras crear la solicitud lanza el notificador), `apps/api/src/app.ts` (cableado)
- Tests: `apps/api/src/modules/avisos/texto-correo.test.ts` (unitario), `apps/api/tests/integracion/gestion/avisos-notificar.test.ts`

**Interfaces que produce:**
- `rolesQueResuelven(tipo: TipoSolicitud): Rol[]` — roles de gimnasio con `solicitudes.resolver` y `PERMISO_DE_SOLICITUD[tipo]`.
- `armarCorreoDeAviso(urlPanel: string): { asunto: string; texto: string; html: string }` — función pura, **sin parámetros de datos del socio**.
- `avisarSolicitudNueva(args: { prisma: ClienteBD; canales: Canales; contexto: ContextoBD; urlPanel: string; solicitud: { id: string; tipo: TipoSolicitud; solicitanteId: string } }): Promise<{ push: number; correos: number; caducadas: number }>` — lee destinatarios en su propia transacción (`enContexto` con el contexto de quien pidió), envía un push por aparato activo, marca inactivos los que respondan `caducada`, y manda el correo a quien no tenga ningún aparato activo solo si `tipo === 'anular_pago'` y `canales.correoPermitido(email)`. Clave de idempotencia del correo: `solicitud-${id}-${usuarioId}`.
- La ruta usa `segundoPlano.lanzar(() => avisarSolicitudNueva(...), tipo => request.log.warn({ tipo }, 'No se pudo avisar de la solicitud'))`.

- [ ] **Paso 1 (pruebas primero):** unitario: `armarCorreoDeAviso` y `AVISO_SOLICITUD` no contienen un nombre, un monto con `$`, un RUT ni la palabra "pago" con cifras (se arma con un entorno de prueba que sí tiene esos datos y se comprueba que ninguno aparece). Integración (con `CanalPushFake` y `CanalFake` de correo): al pedir anular un pago, cada aparato activo de admin y staff recibe un push y el entrenador que pidió no; un aparato inactivo, o de un usuario desactivado, o de un rol que ya no aprueba, no recibe nada; quien tiene dos aparatos recibe dos pushes y **ningún correo**; quien no tiene aparatos recibe un correo; el correo no sale si la dirección no está en `CORREO_SOLO_A`; para `autorizar_ingreso` no sale correo a nadie pero sí push, con urgencia `high` y vigencia 600 s (24 h = 86 400 s para anular pago); un fallo con `caducada` deja ese aparato inactivo, y un fallo sin `caducada` lo deja activo; con `PUSH_MODO=apagado` la solicitud se crea (201), no hay pushes y el correo sale; un push que lanza una excepción no cambia el 201; esperar a `segundoPlano.esperar()` antes de las aserciones.
- [ ] **Paso 2:** implementar el notificador y cablearlo; el `ahora` de la solicitud y el contexto se calculan antes de lanzar la tarea. Lint, typecheck, unitarios y la integración de este archivo. Commit.

## Tarea 5 — Panel: service worker, tarjeta de avisos y baja al cerrar sesión

**Archivos:**
- Crear: `apps/admin/public/sw.js`, `apps/admin/src/lib/avisos-push.ts`, `apps/admin/src/components/solicitudes/avisos-del-celular.tsx`
- Modificar: `apps/admin/next.config.ts` (regla de cabeceras para `/sw.js`: `Cache-Control: no-cache, no-store, must-revalidate`), `apps/admin/src/app/(panel)/solicitudes/page.tsx` (la tarjeta, solo si `puedeResolver`), `apps/admin/src/lib/sesion.tsx` (`cerrarSesion` da de baja el aparato antes de salir)
- Antes de escribir: leer en `node_modules/next/dist/docs/` lo relativo a archivos estáticos de `public/` y a `headers` (el AGENTS.md del panel lo exige).

**`sw.js`** (JavaScript plano, sin build): maneja solo `push` y `notificationclick`. En `push` **siempre** llama a `showNotification` (iOS exige una notificación visible por cada push): usa el texto fijo (`COREXA Gym` / `Hay una solicitud por aprobar`), ícono `/brand/icono-192.png`, `tag: 'solicitudes'`, `renotify: true`, `data: { ruta: '/solicitudes' }`; si el payload viene, solo se usa si trae esos mismos campos de texto cortos y no se muestra ningún otro. En `notificationclick`: cierra la notificación, enfoca una ventana abierta del panel y la lleva a `/solicitudes`, o abre una. **Sin `fetch`, sin caché, sin guardar datos** (CLAUDE.md §14).

**`avisos-push.ts`:**
- `type EstadoAvisos = 'cargando' | 'no-soportado' | 'instalar' | 'no-disponible' | 'bloqueado' | 'inactivo' | 'activo'`
- `leerEstadoAvisos(): Promise<EstadoAvisos>` — `instalar` si es iPhone/iPad y no está en modo `standalone`; `no-soportado` si falta `serviceWorker`, `PushManager` o `Notification`; `bloqueado` si el permiso es `denied`; `no-disponible` si `GET /v1/avisos/clave` dice `disponible: false`; `activo` si hay suscripción en el navegador **y** el permiso es `granted`; si no, `inactivo`.
- `activarAvisos(): Promise<EstadoAvisos>` — se llama desde un toque: registra `/sw.js`, pide el permiso, pide la clave a la API, suscribe (`userVisibleOnly: true`) y la envía a `POST /v1/avisos/suscripcion` con un nombre de aparato corto derivado del navegador ("iPhone", "Android", "Computador"). Si la API falla, deshace la suscripción del navegador.
- `desactivarAvisos(): Promise<EstadoAvisos>` y `darDeBajaAlSalir(): Promise<void>` (da de baja en la API y cancela la suscripción del navegador; atrapa todo error y no tarda más de 2 s: cerrar sesión nunca depende de la red).

**Tarjeta `AvisosDelCelular`:** título "Avisos en este celular"; un texto por estado (en `instalar`: "En iPhone, instala primero la app: botón Compartir → Agregar a pantalla de inicio, y ábrela desde ahí"; en `bloqueado`: "Los avisos están bloqueados en este aparato; actívalos en los ajustes del navegador"; en `no-disponible`: "Los avisos al celular aún no están disponibles; mientras tanto te llegará un correo"); botón "Activar avisos" o "Desactivar avisos"; los cambios se anuncian con el sistema de avisos del panel (`useAvisos`); sin ternarios anidados.

- [ ] **Paso 1:** escribir `sw.js` y la regla de cabeceras; comprobar con `curl` al servidor de desarrollo que `/sw.js` responde 200, tipo JavaScript y `Cache-Control: no-cache…`.
- [ ] **Paso 2:** `avisos-push.ts`, la tarjeta y los dos cableados (página y `cerrarSesion`). Typecheck y lint del panel.
- [ ] **Paso 3:** revisar la tarjeta en escritorio y en celular (390 px) en el navegador de desarrollo, con el estado `inactivo` y `no-soportado`; sin desbordes, con foco visible. Commit.

## Tarea 6 — E2E, documentación, verificación completa y publicación

**Archivos:** `apps/admin/e2e/avisos.spec.ts` (nuevo, escritorio y celular); `README.md` (sección _Solicitudes de aprobación_: avisos, variables, cómo activar, qué se prueba a mano); `CLAUDE.md` solo en "Estado del proyecto"; `.superpowers` del plan (ledger).

- [ ] **E2E:** (1) el administrador abre Solicitudes y ve la tarjeta "Avisos en este celular"; el entrenador no la ve ni su página la pide; (2) `GET /sw.js` responde 200 con tipo JavaScript, sin `Set-Cookie`; (3) con el permiso de notificaciones concedido por Playwright, el estado pasa de `inactivo` a `bloqueado`/`no-soportado` según el navegador **sin** llamar a ningún servicio externo (el suscribir real queda fuera del E2E porque necesita red hacia el servicio de push del navegador).
- [ ] **Documentación:** README (variables `PUSH_MODO`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_CONTACTO`; `pnpm --filter @corexa/api push:claves`; que iOS pide 16.4 o superior y la app instalada; la limitación de no poder retirar avisos); CLAUDE.md "Estado del proyecto".
- [ ] **Verificación completa:** `pnpm format:check`, lint, typecheck, build, unitarios, integración **completa** (una suite de base a la vez), E2E completo (escritorio y celular), `pnpm db:drift`.
- [ ] **Revisión final** de la rama con un revisor fresco (modelo más capaz), con el "Enfoque de revisión" de arriba; un solo pase de arreglos, cada uno con test que falle primero.
- [ ] **Publicar:** PR, CI y SonarCloud en verde, merge (squash) a `main`, y verificar en Render: API y panel en vivo, migración `20261212000000` aplicada, sin errores en los logs, `salud` 200. Producción queda con `PUSH_MODO` sin definir, es decir `apagado`: el correo de respaldo ya funciona; el push espera al paso siguiente.

## Activación en producción y prueba manual (la hace el usuario con el administrador de Cosmos)

1. Confirmar que el iPhone del administrador tiene **iOS 16.4 o superior** (Ajustes → General → Información) y que abre COREXA desde el ícono de la pantalla de inicio.
2. Ejecutar `pnpm --filter @corexa/api push:claves` en el notebook y cargar en Render (corexa-api → Environment) `PUSH_MODO=real`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y `VAPID_CONTACTO=mailto:<un correo de DevQuad>`. La clave privada no se pega en el chat. Render reinicia la API.
3. El administrador abre Solicitudes → "Activar avisos" → acepta el permiso.
4. Un entrenador (o una cuenta de prueba) pide anular un pago de prueba: el aviso debe llegar **con el teléfono bloqueado** y decir solo "Hay una solicitud por aprobar"; al tocarlo abre Solicitudes.
5. Cerrar sesión en ese aparato y repetir el paso 4: no debe llegar nada. Volver a entrar y reactivar.
6. Si falla el push, el contador del menú y el correo siguen funcionando; revisar los logs de la API (solo se registra el tipo del error).
