# Cartel de ingreso con QR — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un QR impreso que el socio escanea con su celular para marcar su ingreso escribiendo solo su RUT, registrado en el mismo sistema de asistencia.

**Architecture:** Tabla nueva `carteles_asistencia` (un cartel activo por gimnasio) y columna `asistencias.cartel_id`. Rutas públicas `/v1/asistencia/cartel/:codigo/*` que resuelven el gimnasio con una función `SECURITY DEFINER` (como la tablet) y reutilizan `registrarIngreso`. Página pública `/marcar/[codigo]` en el panel y administración del cartel en Asistencia → Tablets y códigos.

**Tech Stack:** Fastify 5, Zod 4, Prisma 7, PostgreSQL 18 con RLS, Next 16, Tailwind 4, `qrcode` (ya instalado), Vitest y Playwright.

**Spec:** `docs/superpowers/specs/2026-11-29-asistencia-cartel-design.md`

## Global Constraints

- Sin dependencias nuevas.
- Respuesta única al marcar (socio activo, inactivo o RUT desconocido): `Listo. Si estás inscrito en <gimnasio>, tu ingreso quedó registrado.`
- Cartel inactivo o código desconocido: `Este cartel ya no está activo. Acércate a recepción.`
- Límite superado: `Demasiados intentos. Usa la tablet o acércate a recepción.`
- RUT con dígito verificador incorrecto (solo en el celular): `Revisa tu RUT, parece mal escrito.`
- Por el cartel, un ingreso nuevo cuenta si pasaron 180 minutos desde el anterior del socio (cualquier origen). Tablet y recepción siguen con 10.
- Socio inactivo por el cartel: se registra con alerta `inactivo`.
- 40 solicitudes de marcado por IP cada 15 minutos (multiplicado por `FACTOR_LIMITES_AUTH`).
- La respuesta de marcado tarda al menos 400 ms, exista o no el socio.
- El RUT nunca se escribe en los registros del servidor ni en la auditoría.
- Reglas de `CLAUDE.md` §6, §7 y §11: RLS con USING y WITH CHECK, permisos por columna, sin DELETE.
- SonarCloud en 0 avisos nuevos y 0 % de duplicación; textos en español de Chile.
- Todo en la rama `asistencia-cartel`. **No fusionar a `main` sin el OK del usuario** (producción; se publica después del pago de Render del 2026-12-01).

## Review Focus

1. **Celular con un RUT guardado de un socio que ya no está:** debe recibir la misma respuesta única, y "Usar otro RUT" debe borrarlo. → Test E2E en Task 4.
2. **Dos toques rápidos en "Marcar mi ingreso":** un solo ingreso. → Test de concurrencia en Task 3.
3. **QR viejo después de "Cambiar QR":** muestra "cartel inactivo" y no registra. → Test en Task 3.
4. **RUT escrito con puntos, espacios o "k" minúscula:** debe encontrar al socio. → Test en Task 3.
5. **Socio de otro gimnasio escribe su RUT en este cartel:** no se registra en ninguno. → Test en Task 2 (aislamiento) y Task 3.

---

### Task 1: Tipos y textos compartidos

**Files:**
- Modify: `packages/shared/src/asistencia.ts`
- Modify: `packages/shared/src/esquemas/asistencia.ts`
- Modify: `packages/shared/src/auditoria.ts`
- Modify: `apps/admin/src/lib/formato-asistencia.ts` (`TEXTO_ORIGEN.cartel = 'Cartel'`)
- Modify: `apps/api/src/modules/exportaciones/libro.ts` (`ORIGENES.cartel = 'Cartel'`)
- Test: `packages/shared/src/asistencia.test.ts` (crear si no existe)

**Interfaces:**
- Produces:
  - `ORIGENES_ASISTENCIA = ['tablet', 'recepcion', 'cartel']`
  - `MINUTOS_ANTIRREBOTE_CARTEL = 180`
  - `esCodigoCartel(texto: string): boolean` (mismo formato de 22 caracteres base64url que el código del socio)
  - `esquemaMarcarCartel = z.strictObject({ rut: esquemaRut })`
  - `esquemaRespuestaCartel = z.object({ mensaje: z.string() })`
  - `esquemaEstadoCartel = z.object({ gimnasio: z.string() })`
  - `esquemaCartel = z.object({ id: z.string(), codigo: z.string(), creadoEn: z.string() })` y `esquemaCartelActual = z.object({ cartel: esquemaCartel.nullable() })`
  - `mensajeCartel(gimnasio: string): string` con la respuesta única
  - `ACCIONES_AUDITORIA.ASISTENCIA_ACTIVAR_CARTEL = 'asistencia.activar_cartel'` y `ASISTENCIA_DESACTIVAR_CARTEL = 'asistencia.desactivar_cartel'`
  - Tipos `Cartel`, `RespuestaCartel`

- [ ] **Step 1: Write the failing tests** `esCodigoCartel` (acepta 22 caracteres `[A-Za-z0-9_-]`, rechaza 21, 23 y `/`), `mensajeCartel('Gimnasio Cosmos')` igual a `Listo. Si estás inscrito en Gimnasio Cosmos, tu ingreso quedó registrado.`, y `esquemaMarcarCartel.parse({ rut: '12.345.678-5' }).rut === '12345678-5'`.
- [ ] **Step 2: Run** `pnpm --filter @corexa/shared test` — Expected: FAIL.
- [ ] **Step 3: Implement** lo de Interfaces; `esCodigoCartel` reutiliza la expresión `FORMATO_CODIGO` existente.
- [ ] **Step 4: Run** `pnpm --filter @corexa/shared test && pnpm typecheck` — Expected: PASS (el typecheck obliga a completar `TEXTO_ORIGEN`).
- [ ] **Step 5: Commit** `feat(asistencia): tipos y textos del cartel de ingreso`

### Task 2: Base de datos

**Files:**
- Create: `apps/api/prisma/migrations/20261201000000_cartel_asistencia/migration.sql`
- Modify: `apps/api/prisma/schema.prisma` (modelo `CartelAsistencia`, `Asistencia.cartelId`, relaciones en `Gimnasio` y `Usuario`)
- Modify: `apps/api/src/lib/db/sin-contexto.ts`
- Modify: `apps/api/prisma/seed/sembrar.ts` (borrar `carteles_asistencia` del gimnasio, como hoy borra dispositivos)
- Test: `apps/api/tests/integracion/seguridad/asistencia-aislamiento.test.ts`

**Interfaces:**
- Produces:
  - Tabla `carteles_asistencia(id uuidv7, gimnasio_id, codigo char(22) unique, creado_por, creado_en, desactivado_en, desactivado_por)`; CHECK de formato del código; índice único parcial `(gimnasio_id) WHERE desactivado_en IS NULL`; `UNIQUE (gimnasio_id, id)`; RLS `FOR ALL` con USING y WITH CHECK; `GRANT SELECT, INSERT` y `UPDATE (desactivado_en, desactivado_por)`.
  - `asistencias.cartel_id uuid` con FK compuesta `(gimnasio_id, cartel_id)`; reemplazar `asistencias_origen_check` por uno que acepte `('cartel' AND cartel_id NOT NULL AND dispositivo_id IS NULL AND registrado_por IS NULL)` y exija `cartel_id IS NULL` en los otros dos orígenes.
  - Función `cartel_por_codigo(p_codigo text) RETURNS TABLE (id uuid, gimnasio_id uuid, creado_por uuid, gimnasio text)`, `SECURITY DEFINER`, solo si el cartel no está desactivado y el gimnasio está activo; `GRANT EXECUTE` solo a `corexa_aplicacion`.
  - `eliminar_gimnasio_vacio()` redefinida (copiar la vigente de `20261129000000_asistencia`) agregando `DELETE FROM public.carteles_asistencia` antes de borrar usuarios.
  - `buscarCartelPorCodigo(prisma, codigo): Promise<{ id: string; gimnasioId: string; creadoPorId: string; gimnasio: string } | null>` en `sin-contexto.ts`.

- [ ] **Step 1: Write the failing tests** en el archivo de aislamiento: el gimnasio A no ve ni crea carteles del B; una asistencia `cartel` con el `cartel_id` de otro gimnasio falla; `buscarCartelPorCodigo` devuelve null para un cartel desactivado y para uno de un gimnasio inactivo.
- [ ] **Step 2: Run** `pnpm --filter @corexa/api test:integracion -- asistencia-aislamiento` — Expected: FAIL. (Requiere el consentimiento de Prisma para resetear `corexa_test`.)
- [ ] **Step 3: Implement** migración, esquema y función de lectura.
- [ ] **Step 4: Run** el mismo comando y `pnpm db:drift` — Expected: PASS y sin diferencias.
- [ ] **Step 5: Commit** `feat(asistencia): tabla de carteles y origen "cartel"`

### Task 3: API del cartel

**Files:**
- Modify: `apps/api/src/modules/asistencia/servicio.ts`
- Create: `apps/api/src/modules/asistencia/rutas-cartel.ts` (rutas públicas)
- Create: `apps/api/src/modules/asistencia/carteles.ts` (administración)
- Modify: `apps/api/src/app.ts`
- Test: `apps/api/tests/integracion/gestion/asistencia-cartel.test.ts`

**Interfaces:**
- Consumes: Task 1 y `buscarCartelPorCodigo` de Task 2.
- Produces:
  - `DatosIngreso` gana `cartelId?: string` y `minutosAntirrebote?: number` (por defecto `MINUTOS_ANTIRREBOTE`).
  - Públicas, prefijo `/v1/asistencia/cartel`, `config.publica: true`, `verificarOrigen` en ambas:
    - `GET /:codigo` → 200 `esquemaEstadoCartel`; 404 con el texto de cartel inactivo.
    - `POST /:codigo/ingresos` body `esquemaMarcarCartel` → 200 `esquemaRespuestaCartel`; 404 cartel inactivo; 429 por límite.
  - Administración, prefijo `/v1/asistencia/carteles`, permiso `asistencia.dispositivos`:
    - `GET /` → `esquemaCartelActual`.
    - `POST /` → 201 `{ cartel }`: desactiva el vigente (si hay) y crea uno; código `randomBytes(16).toString('base64url')`; audita `ASISTENCIA_ACTIVAR_CARTEL`.
    - `POST /desactivar` → 200 `esquemaCartelActual` con `cartel: null`; audita `ASISTENCIA_DESACTIVAR_CARTEL`; idempotente.

El marcado: valida el código con `esCodigoCartel` (si no, 404 sin consultar), resuelve el cartel, abre `enContexto` con `{ gimnasioId, usuarioId: creadoPorId }`, busca el socio por `rut` (ya normalizado por el esquema), y si existe llama a `registrarIngreso` con `origen: 'cartel'`, `cartelId` y `minutosAntirrebote: MINUTOS_ANTIRREBOTE_CARTEL`. Activo o no, registra; desconocido, no. Siempre responde `mensajeCartel(gimnasio)` después de completar al menos 400 ms desde que llegó la solicitud. Límite de la ruta: `{ max: 40, timeWindow: '15 minutes' }` con el mismo factor que `rutas-recuperacion.ts` (`config.FACTOR_LIMITES_AUTH`).

- [ ] **Step 1: Write the failing tests**
  - `marca al socio activo con origen cartel y la respuesta única`
  - `socio inactivo: misma respuesta y asistencia con alerta inactivo`
  - `RUT desconocido y RUT de otro gimnasio: misma respuesta y ninguna asistencia en ningún gimnasio`
  - `acepta el RUT con puntos y k minúscula`
  - `dentro de 3 horas no crea otra; a las 3 horas y 1 minuto sí` (ajustar `registrado_en` de la anterior con el migrador)
  - `dos marcas simultáneas crean una sola asistencia`
  - `cartel desactivado, reemplazado o de gimnasio inactivo: 404 y nada registrado`
  - `sin Origin permitido: 403`
  - `el límite responde 429 al pasar 40` (con factor 1)
  - `solo el admin crea, ve y desactiva; staff recibe 403; quedan auditados sin RUT`
- [ ] **Step 2: Run** `pnpm --filter @corexa/api test:integracion -- asistencia-cartel` — Expected: FAIL.
- [ ] **Step 3: Implement** servicio, rutas y registro en `app.ts`.
- [ ] **Step 4: Run** ese archivo y luego toda la integración de asistencia (`-- asistencia`) — Expected: PASS, sin cambios en las pruebas de tablet.
- [ ] **Step 5: Commit** `feat(asistencia): marcar el ingreso con el cartel y administrarlo`

### Task 4: Panel

**Files:**
- Create: `apps/admin/src/app/marcar/[codigo]/page.tsx` (pública, fuera de `(panel)`)
- Create: `apps/admin/src/components/cartel/marcar.tsx` (formulario y estados)
- Create: `apps/admin/src/components/asistencia/cartel.tsx` (sección de administración)
- Create: `apps/admin/src/app/(panel)/asistencia/cartel/page.tsx` (vista para imprimir)
- Modify: `apps/admin/src/components/asistencia/tablets.tsx` (agrega la sección)
- Test: `apps/admin/e2e/cartel.spec.ts`

**Interfaces:**
- Consumes: rutas de Task 3; `ImagenQr` de `components/socios/qr.tsx`; `URL_API` de `lib/api`.
- Produces: el QR del cartel contiene `${window.location.origin}/marcar/${codigo}`.

Página pública: llama sin credenciales; muestra el nombre del gimnasio; campo "RUT" con `esRutValido` antes de enviar; casilla "Recordar mi RUT en este celular" marcada por defecto (clave `localStorage` `corexa-rut-cartel`); con RUT guardado muestra el RUT formateado, "Marcar mi ingreso" y "Usar otro RUT" (borra la clave). 429 → texto de límite; 404 → texto de cartel inactivo; error de red → "Sin conexión, intenta en un momento." Botón deshabilitado mientras envía. Aspecto de la marca (fondo `brand-deep`, como `/tablet`), legible en celular.

Administración (solo admin): sin cartel, botón "Crear cartel"; con cartel, el QR, "Imprimir cartel" (enlace a `/asistencia/cartel`), "Cambiar QR" y "Desactivar", ambos con diálogo de confirmación que explica que el cartel impreso dejará de servir. Vista de impresión: tamaño carta, nombre del gimnasio, QR grande, "Escanea con tu celular para marcar tu ingreso" y "Necesitas tu RUT".

- [ ] **Step 1: Write the failing E2E** en `cartel.spec.ts` (proyecto `celular` y `escritorio`, agregar `cartel` al `testMatch` de celular):
  - `el admin crea el cartel, un socio marca con su RUT y aparece en Hoy con origen Cartel`
  - `con el RUT recordado basta un toque; "Usar otro RUT" lo olvida`
  - `un RUT que no es socio recibe la misma respuesta y no aparece en Hoy`
  - `al cambiar el QR, el enlace anterior muestra "Este cartel ya no está activo"`
  - `el RUT mal escrito se avisa sin enviar`
- [ ] **Step 2: Run** `pnpm --filter @corexa/admin exec playwright test cartel` — Expected: FAIL.
- [ ] **Step 3: Implement** las pantallas.
- [ ] **Step 4: Run** `pnpm lint && pnpm typecheck && pnpm --filter @corexa/admin exec playwright test` — Expected: todo PASS, sin desplazamiento horizontal en `/marcar` a 360 px.
- [ ] **Step 5: Commit** `feat(asistencia): página para marcar con el cartel y su administración`

### Task 5: Cierre

**Files:**
- Modify: `README.md` (sección de asistencia: cartel, cómo imprimirlo y la respuesta única)
- Modify: `CLAUDE.md` (solo "Estado del proyecto")
- Modify: `docs/superpowers/specs/2026-11-28-asistencia-design.md` (nota al pie: el QR en la pared se revirtió el 2026-11-29)

- [ ] **Step 1: Run** `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm test:integracion && pnpm build && pnpm db:drift` — Expected: todo en verde.
- [ ] **Step 2: Actualizar** la documentación con lo verificado y lo no probado (celular real, iPhone).
- [ ] **Step 3: Commit y push de la rama** `docs: cartel de ingreso`; esperar el CI en verde.
- [ ] **Step 4: Antes de pedir el OK para publicar:** comprobar en producción qué IP ve la API (`req.ip`) detrás de Render y Cloudflare con dos conexiones distintas; si es la misma, avisar al usuario y no publicar hasta ajustar `TRUST_PROXY`.
