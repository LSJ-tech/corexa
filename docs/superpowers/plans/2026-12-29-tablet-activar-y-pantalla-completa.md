# Tablet de entrada con código y a pantalla completa: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** activar la tablet de entrada sin iniciar sesión en ella y dejarla mostrando solo la cámara.

**Architecture:** el panel crea un código de un solo uso que nace con su gimnasio y su autor; la tablet lo lee con la cámara que ya usa (o se escribe) y una ruta pública lo cambia por la misma cookie de siempre. `/tablet` pasa a tener su propio manifiesto, mantiene la pantalla encendida, recupera la cámara y se recarga sola.

**Tech Stack:** el del repositorio. Sin dependencias ni variables nuevas.

**Spec:** `docs/superpowers/specs/2026-12-29-tablet-activar-y-pantalla-completa-design.md` (aprobada el 2026-12-29).

**Rama:** `tablet-entrada`, que ya incluye los PR #71, #72 y #73.

## Precisiones respecto del diseño

1. **La ventana sabe que la tablet se activó** consultando la lista de tablets cada 3 segundos mientras está abierta: la que no estaba al crear el código es la nueva. No hace falta otra ruta.
2. **Un código que no sirve responde 400** con el código de error propio `CODIGO_TABLET_INVALIDO`, no 401: en las rutas de la tablet el 401 significa "esta tablet no está activada".
3. **Las reglas que se pueden probar sin navegador** (formato del código y cuándo recargar) van en `packages/shared`, porque el panel no tiene pruebas unitarias.

## Global Constraints

- El código: 8 caracteres de `23456789ABCDEFGHJKMNPQRSTUVWXYZ`, con `randomInt` de `node:crypto`. Vence a los **10 minutos**, sirve **una vez** y crear otro reemplaza al anterior. En la base va solo su hash.
- QR de activación: `CXT1:<código>`. QR del socio: `CXA1:<código>`. Ninguno se acepta en lugar del otro.
- El código nunca va en la auditoría, los registros ni los mensajes de error.
- Un solo mensaje para código inexistente, usado, vencido, reemplazado, de un autor desactivado o de un gimnasio cerrado: `Ese código no sirve o ya venció. Crea otro en Asistencia → Tablets y códigos.`
- Límite de `/activar`: 10 cada 15 minutos por IP, multiplicado por `FACTOR_LIMITES_AUTH`.
- Crear códigos exige `asistencia.dispositivos` (administrador y staff). Sin permisos nuevos.
- La cookie de la tablet no cambia (nombre, ruta ni duración). Las tablets activas siguen funcionando.
- "Activar en este equipo" sigue igual, con los mismos textos de sus botones.
- No se cambian los textos legales ni `VERSION_TERMINOS`. No se crea ni modifica el logotipo. Repositorio público: solo datos ficticios. Las pruebas no dependen de la hora real.

## Review Focus

1. **Un QR rechazado queda frente a la cámara:** se envía una sola vez, no hasta agotar los 10 intentos (Task 3).
2. **Un socio muestra su carnet a una tablet sin activar, o alguien muestra un QR de activación a una activa:** no pasa nada (Task 3).
3. **La cámara está bloqueada o no hay:** igual se puede activar escribiendo el código (Task 3).
4. **Se apaga y se prende la pantalla:** la cámara vuelve, sin dos lectores a la vez registrando doble (Task 4).
5. **A las 4 de la mañana no hay internet:** no se recarga y la página sigue en pie (Task 4).

---

### Task 1: Base y reglas compartidas

**Files:** Create `apps/api/prisma/migrations/20270102000000_activar_tablet/migration.sql`, `packages/shared/src/tablet.ts`, `packages/shared/src/tablet.test.ts`, `apps/api/tests/integracion/seguridad/activar-tablet-aislamiento.test.ts`. Modify `apps/api/prisma/schema.prisma`, `apps/api/src/lib/db/sin-contexto.ts`, `packages/shared/src/index.ts`, `packages/shared/src/esquemas/asistencia.ts`, los códigos de error de `packages/shared`.

**Produces:**
- Tabla `activaciones_tablet`: `gimnasio_id` (PK), `nombre VARCHAR(60)`, `codigo_hash CHAR(64)` único, `creado_por`, `creado_en`, `vence_en`, `usado_en NULL`. Las dos llaves foráneas con `ON DELETE CASCADE ON UPDATE RESTRICT`. RLS con `USING` y `WITH CHECK` por gimnasio; el `WITH CHECK` exige además que `creado_por` sea de ese gimnasio, como en `codigos_datos`. `GRANT SELECT, INSERT` y `UPDATE` de todas las columnas menos `gimnasio_id`. Sin `DELETE`.
- `activacion_por_codigo(p_hash text)` (`SECURITY DEFINER`, `search_path` fijo, sin `PUBLIC`): `gimnasio_id`, `creado_por` y `nombre` si `usado_en IS NULL`, `vence_en > now()` y el gimnasio y el autor están activos. Comparar `codigo_hash = p_hash::char(64)` para que use el índice.
- En `sin-contexto.ts`: `buscarActivacionPorHash(prisma, codigoHash): Promise<{ gimnasioId: string; creadoPorId: string; nombre: string } | null>`, y su mención en el comentario de cabecera.
- En `packages/shared/src/tablet.ts`:
  - `ALFABETO_ACTIVACION`, `LARGO_ACTIVACION = 8`, `MINUTOS_ACTIVACION = 10`, `PREFIJO_ACTIVACION = 'CXT1:'`, `HORAS_ENTRE_RECARGAS = 12`.
  - `normalizarCodigoActivacion(texto: string): string | null` (quita espacios y guiones, pasa a mayúsculas).
  - `formatearCodigoActivacion(codigo: string): string` → `K7QM-4XNP`.
  - `contenidoActivacion(codigo: string): string` y `codigoDeActivacion(texto: string): string | null`.
  - `tocaRecargar(p: { cargadaEn: Date; ahora: Date; volvio: boolean }): boolean`: 12 horas o más, y además `volvio` o que en Chile sean las 3 o las 4.
- En los esquemas: `esquemaCodigoActivacion` (`codigo`, `venceEn`) y `esquemaActivarTablet` (`strictObject`, `codigo` de hasta 40 caracteres).
- `CODIGOS_ERROR.CODIGO_TABLET_INVALIDO`.

- [ ] **Step 1: pruebas que fallan.** Unitarias: `'k7qm-4xnp'`, `' K7QM 4XNP '` y `'K7QM4XNP'` dan `'K7QM4XNP'`; `'K7QM-4XN0'`, `'K7QM-4XNI'`, 7 y 9 caracteres dan `null`; `codigoDeQr('CXT1:K7QM4XNP')` y `codigoDeActivacion('CXA1:' + 22 caracteres)` dan `null`; `tocaRecargar` con 11 h 59 min nunca, con 12 h a las 03:00 y 04:59 de Chile sí, a las 02:59 y 05:00 no, a las 15:00 solo si `volvio`, en horario de verano y de invierno. Integración: sin contexto no se ve nada; el gimnasio A no lee, crea ni cambia la fila de B; no se puede poner de autor a un usuario de otro gimnasio; la aplicación no puede borrar; la función no resuelve un código usado, vencido, de un autor desactivado ni de un gimnasio inactivo; `eliminar_gimnasio_vacio` y `eliminar_usuario_sin_actividad` funcionan con un código pendiente.
- [ ] **Step 2:** FAIL. **Step 3:** migración y código. **Step 4:** esas pruebas, `gimnasios-alta-baja`, `eliminar-usuario`, `seed`, `invariantes` y `db:drift` → PASS.
- [ ] **Step 5:** commit `feat(tablet): base y reglas del código de activación`.

### Task 2: API para crear el código y activar

**Files:** Create `apps/api/src/modules/asistencia/activacion.ts`, `apps/api/tests/integracion/gestion/asistencia-activar-tablet.test.ts`. Modify `modules/asistencia/dispositivos.ts`, `modules/asistencia/rutas-tablet.ts`, `lib/errores.ts`.

**Consumes:** todo lo de Task 1.

**Produces:**
- `activacion.ts`: `generarCodigoActivacion(): string`; `crearDispositivo(tx, { gimnasioId, usuarioId, nombre, tokenHash, conCodigo }): Promise<DispositivoAsistencia>`, que inserta y audita `ASISTENCIA_ACTIVAR_TABLET` con `{ nombre, conCodigo }`. `dispositivos.ts` lo usa con `conCodigo: false`.
- `POST /v1/asistencia/dispositivos/codigo` `{ nombre }` → 201 `esquemaCodigoActivacion`, con el código sin guion. Reemplaza la fila del gimnasio (`upsert`) y deja `usado_en` nulo.
- `POST /v1/asistencia/tablet/activar` `{ codigo }` → 200 `esquemaEstadoTablet` más la cookie. Orden: `verificarOrigen`, normalizar (si es `null`, el error sin consultar la base), `buscarActivacionPorHash`, y en `enContexto` un `updateMany` que marca `usado_en` solo si sigue vigente. Si no marcó exactamente una fila, el error. Después `crearDispositivo`.
- `codigoTabletInvalido(): ErrorApp` (400).

- [ ] **Step 1: pruebas que fallan:** administrador y staff crean el código, el entrenador recibe 403; activar escribiéndolo con guion y en minúsculas entrega una cookie con la que `/estado` y `/ingresos` funcionan; el nombre es el que se puso en el panel; usado, vencido, reemplazado, inventado, con el autor desactivado y con el gimnasio inactivo responden el mismo 400 y sin cookie; dos activaciones simultáneas dejan un 200, un 400 y un solo dispositivo; sin `Origin` permitido, rechazo; el intento 11 responde 429; la auditoría dice el autor, el nombre y `conCodigo: true`; el código no aparece en la auditoría ni en `lineasLog`; "Activar en este equipo" sigue igual con `conCodigo: false`.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** esas pruebas, `asistencia-tablet`, `asistencia-aislamiento` y `asistencia-bloqueo` → PASS.
- [ ] **Step 5:** commit `feat(tablet): activar la tablet con un código de un solo uso`.

### Task 3: Activar desde el panel y desde la tablet

**Files:** Create `apps/admin/src/components/asistencia/activar-tablet.tsx`, `apps/admin/src/components/tablet/pantalla-ingreso.tsx`, `apps/admin/src/components/tablet/activar.tsx`, `apps/admin/src/components/tablet/usar-camara.ts`, `apps/admin/e2e/camara.ts`, `apps/admin/e2e/activar-tablet.spec.ts`. Modify `components/asistencia/tablets.tsx`, `components/tablet/api.ts`, `components/socios/qr.tsx`, `app/tablet/page.tsx`, `e2e/asistencia.spec.ts`.

**Consumes:** las dos rutas de Task 2 y `tablet.ts` de Task 1.

**Produces:**
- `ImagenQr` acepta `alt` opcional (por defecto, el de hoy).
- Tarjeta **"Activar una tablet"**, primera de la página: tres pasos ("En la tablet, abre `<origen>/tablet` y agrégala a la pantalla de inicio.", "Abre el ícono «Ingreso».", "Crea el código y muéstraselo a la cámara."), el nombre (parte en "Tablet entrada") y "Crear código".
- Ventana `Activar "<nombre>"`: QR con `alt="QR de activación"`, código formateado, "Vence en m:ss", "Muéstralo a la cámara de la tablet, o escríbelo en ella." y "Cerrar". Al vencer oculta el QR y ofrece "Crear otro código". Al aparecer una tablet nueva se cierra, avisa `<nombre> quedó activada.` y recarga la lista. Deja de consultar al cerrarse, vencer o quedar la página oculta.
- La tarjeta actual pasa a titularse **"Usar este mismo equipo"**, después de la nueva.
- `api.ts`: `activarTablet(codigo: string): Promise<string>` (devuelve el gimnasio) y `CodigoRechazado` con el mensaje de la API para 400 y 429.
- `/tablet` sin activar: "Activa esta tablet", la cámara, "Muestra aquí el QR de activación", el campo "Código de activación" con el botón "Activar", "Se crea en COREXA → Asistencia → Tablets y códigos." y "Si eres socio, acércate a recepción." Reemplaza el mensaje de tablet desactivada. Sin cámara queda solo el campo.
- Un código rechazado por la cámara muestra el error y no se reenvía mientras la cámara siga leyendo el mismo; escribirlo a mano sí lo intenta.
- `page.tsx` queda como componente de servidor que solo muestra `PantallaIngreso`. `usarCamara` entrega el `ref` del video, si hay cámara y una lectura a la vez.
- `e2e/camara.ts`: `VIDEO`, `OPCIONES_CAMARA` y `escribirVideo(contenido)`, movidos desde `asistencia.spec.ts` sin cambios.

- [ ] **Step 1: E2E que fallan** (escritorio y celular): crear el código en el panel, activarlo en otro contexto escribiéndolo, ver que la ventana se cierra con el aviso y que la tablet queda en la lista; lo mismo con la cámara simulada, y después registrar un ingreso; un QR inventado frente a la cámara produce **una** sola solicitud a `/activar` y muestra el mensaje; un QR de socio en una tablet sin activar no produce solicitudes; con la cámara denegada se activa escribiendo; desactivarla en el panel la devuelve a "Activa esta tablet". Capturas de la tarjeta, la ventana y la pantalla de la tablet, a 1280 y 390 px, sin desborde.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** ese archivo y `asistencia.spec.ts` en los dos proyectos → PASS.
- [ ] **Step 5:** commit `feat(panel): activar la tablet mostrándole un código`.

### Task 4: Ícono "Ingreso" y tablet que se mantiene sola

**Files:** Create `apps/admin/src/app/tablet/manifest.webmanifest/route.ts`, `apps/admin/src/components/tablet/usar-pantalla-encendida.ts`, `apps/admin/src/components/tablet/usar-recarga.ts`, `apps/admin/e2e/tablet-dedicada.spec.ts`. Modify `app/tablet/page.tsx`, `components/tablet/usar-camara.ts`, `components/tablet/pantalla-ingreso.tsx`, `components/asistencia/activar-tablet.tsx`.

**Consumes:** `PantallaIngreso` y `usarCamara` de Task 3; `tocaRecargar` de Task 1.

**Produces:**
- Manifiesto con `name` y `short_name` "Ingreso", `id`, `start_url` y `scope` `/tablet`, `display: 'fullscreen'`, y colores, idioma e íconos del manifiesto del panel. La página lo declara en su `metadata`, con `appleWebApp: { capable: true, title: 'Ingreso' }` y `robots` sin indexar.
- `usarPantallaEncendida()`: pide `navigator.wakeLock` al montar y cada vez que la página vuelve a estar a la vista; si no existe o lo rechazan, no hace nada. Lo suelta al desmontar.
- La cámara se reinicia al volver a la vista si su pista terminó o quedó silenciada, cerrando antes la anterior. Nunca hay dos lecturas en paralelo.
- `usarRecarga(activada: boolean)`: revisa cada 10 minutos y al volver a la vista. Recarga solo si `tocaRecargar(...)`, la tablet está activada, no hay un resultado en pantalla, el permiso de la cámara figura como `granted` y responden tanto `/estado` como la propia página.
- Texto plegado **"Cómo dejar la tablet solo para ingresos"** en la tarjeta "Activar una tablet", con los pasos del §6 del diseño.

- [ ] **Step 1: E2E que fallan:** el manifiesto de `/tablet` responde y abre `/tablet`, y el del panel no cambia; con `navigator.wakeLock` simulado se pide al abrir y otra vez al volver, y si lo rechazan la página sigue leyendo; con la pista terminada, al volver se pide otra vez la cámara y un socio marca **un** solo ingreso; con el reloj de Playwright adelantado 13 horas y la página volviendo a la vista, recarga; no recarga si `/estado` falla, si la página no responde ni si el permiso es `prompt`.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** ese archivo, `activar-tablet.spec.ts`, `asistencia.spec.ts` e `instalar.spec.ts` en los dos proyectos → PASS.
- [ ] **Step 5:** commit `feat(tablet): ícono Ingreso a pantalla completa, siempre encendido`.

### Task 5: Documentación y cierre (sesión principal)

**Files:** Modify `README.md` (_Control de asistencia_), `CLAUDE.md` (_Estado del proyecto_), el diseño (precisiones de lo construido).

- [ ] **Step 1:** README: activar con código, el ícono, cómo bloquear la tablet en Android y en iPad, qué hacer si la pantalla se apaga y qué cambia para una tablet ya activa.
- [ ] **Step 2:** revisión completa de la rama, con las capturas.
- [ ] **Step 3:** formato, lint, tipos, unitarias, integración completa con base nueva, los E2E de la tablet, `db:drift` y build → PASS.
- [ ] **Step 4:** commit, push y PR; CI y SonarCloud en verde.
- [ ] **Step 5:** prueba a mano del usuario con una tablet Android antes de darlo por terminado.
