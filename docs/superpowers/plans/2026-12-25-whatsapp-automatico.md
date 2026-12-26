# WhatsApp automático: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que los cuatro avisos de cobranza salgan solos por WhatsApp desde el número de cada gimnasio, y publicarlo apagado.

**Architecture:** la conexión de cada gimnasio vive en `cuentas_whatsapp`, con la clave cifrada, igual que la de Mercado Pago. La tarea diaria pide el canal del gimnasio que está procesando en vez de uno global. Meta avisa entregas y fallas a un webhook firmado que solo anota; la tarea diaria decide después si el aviso pasa a correo. La ventana de Meta se carga en una página estática aparte, `apps/conectar`.

**Tech Stack:** el del repositorio, sin dependencias nuevas.

**Spec:** `docs/superpowers/specs/2026-12-25-whatsapp-automatico-design.md` (aprobada el 2026-12-25). Cubre sus etapas 1 a 3; las 4 y 5 dependen de Meta y del usuario.

**Rama:** `whatsapp-automatico`, desde `main` (`e7d82e0`).

## Precisiones respecto del diseño (se aprueban con este plan)

1. **La conexión se termina en el panel, no en la página aparte.** `conectar.corexa.cl` solo abre la ventana de Meta y devuelve al panel, que termina con la sesión del administrador. Así nadie puede hacer que otro administrador conecte su WhatsApp a un gimnasio ajeno con un enlace tramposo.
2. **La falla tardía la resuelve la tarea diaria.** El webhook solo anota que no llegó, porque puede avisar antes de que el envío termine de registrarse.
3. **Un problema de WhatsApp en un gimnasio no frena a los demás.** Hoy quedarse sin cupo detiene la tarea completa; eso queda solo para el correo.
4. **El problema de la cuenta se limpia con una prueba exitosa:** el administrador arregla su tarjeta y aprieta "Enviarme una prueba".
5. **La página `conectar.corexa.cl` se construye pero no se publica:** necesita la aplicación de Meta creada.

## Global Constraints

- Se envía por WhatsApp solo si se cumple todo: `WHATSAPP_MODO` distinto de `apagado`, función `whatsapp_automatico` en el plan, cuenta conectada, encendida y sin problema, mensaje aprobado y en categoría `UTILITY`, socio que aceptó y con celular. Si no, correo como hoy.
- `render.yaml` sigue con `WHATSAPP_MODO: apagado`. Ninguna prueba llama a Meta.
- Clave, código de Meta, teléfonos y textos **nunca** en respuestas, registros ni auditoría. Las conversaciones entrantes no se guardan ni se registran.
- La firma del webhook es obligatoria, también en `fake`. Se calcula sobre los bytes recibidos y se compara con `timingSafeEqual`.
- Solo el rol `admin`, nunca el soporte, conecta, prueba, enciende y desconecta.
- Tope de 200 socios distintos por gimnasio en 24 horas móviles. Ventana de 9:00 a 20:59 de Chile, sin cambios.
- Al encender no se manda nada atrasado.
- Textos exactos: los de la §5 del diseño. No se tocan los del correo ni el WhatsApp manual, los textos legales ni `VERSION_TERMINOS`.
- Antes de escribir cada llamada a Meta se confirma su forma en la documentación oficial; lo que no se pueda confirmar se anota en el informe y en la §13 del diseño.
- Repositorio público: solo datos ficticios. Las pruebas no dependen de la hora real.

## Review Focus

1. **Meta responde "recibido" y después avisa que no llegó:** el socio recibe el correo, y no lo recibe si ya pagó (Task 4).
2. **El aviso de entrega llega antes de que COREXA termine de anotar el envío:** no se pierde ni se pisa (Task 4).
3. **Un gimnasio con la tarjeta rechazada:** los demás gimnasios reciben sus avisos ese día (Task 3).
4. **Dos gimnasios del mismo dueño en la misma cuenta de Meta:** los mensajes ya creados se reutilizan y cada número queda en su gimnasio (Task 5).
5. **Un padre y su hija comparten celular y uno responde BAJA:** vale para ambos en ese gimnasio y no toca a otro gimnasio (Task 4).

---

### Task 1: Base, función del plan y aislamiento

**Files:** Create `apps/api/prisma/migrations/20261229000000_whatsapp_por_gimnasio/migration.sql`, `apps/api/tests/integracion/seguridad/whatsapp-aislamiento.test.ts`. Modify `apps/api/prisma/schema.prisma`, `apps/api/src/lib/db/sin-contexto.ts`, `packages/shared/src/funciones.ts`, `packages/shared/src/permisos.ts`, el seed (borra las tablas nuevas antes que el gimnasio), `tests/integracion/gestion/funciones-plan.test.ts`, `gimnasios-alta-baja.test.ts`.

**Produces:**
- `FUNCIONES_PLAN` suma `whatsapp_automatico` (etiqueta `WhatsApp automático`) y el `CHECK` de `planes_comerciales.funciones`. Permiso `whatsapp.configurar: ['admin']`.
- `cuentas_whatsapp`, una por gimnasio: `waba_id`, `phone_number_id`, `numero_visible`, `token_cifrado`, `pin_cifrado`, `encendida` (default `false`), `problema` y `problema_desde`, `prueba_entregada_en`, `conectada_por`, `conectada_en`, `desconectada_en`, `state_hash`, `state_expira_en`. `CHECK`: encendida exige clave, número y prueba entregada. `phone_number_id` único entre las cuentas conectadas; `waba_id` puede repetirse.
- `mensajes_whatsapp`: `gimnasio_id`, `nombre`, `meta_id`, `categoria`, `estado` (`pendiente` | `aprobado` | `rechazado` | `pausado` | `deshabilitado`), `motivo`. Única `(gimnasio_id, nombre)`.
- `recordatorios` suma `entregado_en TIMESTAMPTZ NULL` y `fallo_entrega VARCHAR(40) NULL`.
- RLS con `USING` y `WITH CHECK`, permisos por columna y sin `DELETE`; `eliminar_gimnasio_vacio()` borra las dos tablas.
- En `sin-contexto.ts`, con funciones `SECURITY DEFINER` mínimas: `buscarGimnasioPorNumeroWhatsapp(prisma, phoneNumberId): Promise<string | null>` y `buscarGimnasiosPorCuentaWhatsapp(prisma, wabaId): Promise<string[]>`. Solo cuentas conectadas de gimnasios activos.

- [ ] **Step 1: pruebas que fallan:** un gimnasio no ve ni cambia la cuenta ni los mensajes de otro, tampoco sin contexto; no se enciende sin prueba entregada ni por SQL; el mismo número en dos gimnasios se rechaza y se admite tras desconectar; la misma cuenta de Meta en dos gimnasios se admite; las búsquedas no resuelven desconectada ni con el gimnasio inactivo; el plan acepta la función nueva y rechaza una inventada; un gimnasio vacío con cuenta se elimina.
- [ ] **Step 2:** FAIL. **Step 3:** migración y código. **Step 4:** esas pruebas, el seed y `db:drift` → PASS.
- [ ] **Step 5:** commit `feat(whatsapp): datos y función del plan por gimnasio`.

### Task 2: Mensajes, errores y cliente de Meta

**Files:** Create `packages/shared/src/plantillas-whatsapp.ts` y su prueba, `apps/api/src/modules/whatsapp/proveedor.ts` (interfaz), `meta.ts` (real), `simulado.ts`, `errores.ts`, `fabrica.ts`, `apps/api/tests/unit/whatsapp-meta.test.ts`, `whatsapp-errores.test.ts`. Modify `config/env.ts`, `.env.example`, `lib/logger.ts`, `tests/unit/mensajeria.test.ts`.

**Produces:**
- `MENSAJES_WHATSAPP`: 7 mensajes `{ nombre, tipo, conPago, cuerpo, pie, boton }`. Nombres `corexa_por_vencer_v1`, `corexa_vencido_v1`, `corexa_moroso_v1`, `corexa_pago_recibido_v1` y los tres primeros con `_pago` antes de `_v1`. Idioma `es`, categoría `UTILITY`, pie `Responde BAJA para no recibir más avisos.`, botón `Pagar` con `https://app.corexa.cl/pagar/{{1}}` (base desde `APP_URL`).
- `mensajePara(tipo, { conPago, aprobados }): string | null`: la versión con botón si está aprobada; si no, la simple; si no, `null`.
- `clasificarErrorMeta(estadoHttp, codigo): 'socio' | 'ritmo' | 'cuenta' | 'mensaje' | 'dudoso' | 'rechazado'`, con la tabla de la §6 del diseño. Un código desconocido con 4xx es `rechazado` (correo, sin reintento).
- `ProveedorWhatsapp`: `canjearCodigo(code)`, `numerosDeLaCuenta(token, wabaId)`, `registrarNumero(token, phoneNumberId, pin)`, `suscribir(token, wabaId)`, `desuscribir(token, wabaId)`, `mensajes(token, wabaId)`, `crearMensaje(token, wabaId, mensaje)`, `enviar(token, phoneNumberId, { destino, mensaje, variables, codigoPago?, referencia })`. `referencia` viaja en `biz_opaque_callback_data`.
- Variables nuevas: `META_APP_ID`, `META_APP_SECRET`, `WHATSAPP_AVISOS_CLAVE` (verificación del webhook) y `WHATSAPP_CLAVE_CIFRADO` (32 bytes en base64). Con `real` son obligatorias junto a `WHATSAPP_API_VERSION`. Todas ocultas en el registro.
- `crearProveedorWhatsapp(config): ProveedorWhatsapp | null` (`null` si está apagado). El canal global sigue hasta la Task 3, para que cada commit compile.

- [ ] **Step 1: pruebas que fallan:** los textos y nombres exactos, y ninguna variable al inicio ni al final; `mensajePara` en sus tres salidas; cada código de la tabla y uno desconocido; cuerpo exacto del envío con y sin botón; sin respuesta y 5xx son dudosos; ningún error lleva teléfono, clave ni texto de Meta; `real` sin una variable no arranca.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** unitarias, lint y tipos → PASS.
- [ ] **Step 5:** commit `feat(whatsapp): mensajes, errores y cliente de Meta`.

### Task 3: Envío con el número de cada gimnasio

**Files:** Create `apps/api/src/modules/whatsapp/canal-gimnasio.ts`, `apps/api/tests/integracion/gestion/whatsapp-envio.test.ts`. Delete `modules/mensajeria/whatsapp.ts`. Modify `modules/recordatorios/{enviar,ejecutar,fallas}.ts`, `modules/mensajeria/{canal,fabrica}.ts`, `config/env.ts`, `.env.example`, `jobs/recordatorios.ts`, los que llaman a `enviarRecordatorio` (aviso de pago recibido), `tests/integracion/gestion/{job-recordatorios,recordatorios-cupo,pago-recibido}.test.ts`.

**Produces:**
- `canalDelGimnasio(tx, deps, gimnasioId): Promise<CanalGimnasio | null>`: `{ aprobados, phoneNumberId, token }` si se cumple todo lo de Global Constraints y no se llegó al tope. Se consulta dentro de la transacción que toma la fila, no una sola vez al inicio.
- Se elimina el número global: `Canales.whatsapp`, `WHATSAPP_TOKEN` y `WHATSAPP_PHONE_NUMBER_ID`.
- `ResultadoRecordatorio` suma `espera_whatsapp`: la fila queda `pendiente` sin gastar el intento y el recorrido **sigue**. Solo el correo devuelve `sin_cupo`.
- Error `cuenta`: `anotarProblema(gimnasioId, codigo)` marca la cuenta y encola un correo a los administradores, una vez por problema; esa fila y las siguientes van por correo, o esperan si el socio solo aceptó WhatsApp. Error `mensaje`: marca ese mensaje como pausado. Error `ritmo`: correo no; espera.
- El respaldo por correo vuelve a mirar la ventana horaria.
- `urlPago` se calcula también para WhatsApp cuando el gimnasio puede cobrar.

- [ ] **Step 1: pruebas que fallan:** cada condición que falta manda correo; dos gimnasios en la misma ejecución usan cada uno su número; la tarjeta rechazada del primero no afecta al segundo y manda un solo correo al administrador; socio solo con WhatsApp espera y sale al resolverse, y no sale si ya no corresponde; 429 no gasta intentos; socio 201 por correo; con y sin botón de pago; al encender no salen avisos atrasados; bajar a Básico entre dos envíos corta el segundo; dudoso pasa a correo como hoy; nada en registros.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** esas pruebas y todas las de recordatorios, morosos y cobro automático → PASS.
- [ ] **Step 5:** commit `feat(whatsapp): los avisos salen del número de cada gimnasio`.

### Task 4: Avisos de Meta

**Files:** Create `apps/api/src/modules/whatsapp/rutas-avisos.ts`, `firma.ts`, `entregas.ts`, `baja.ts`, `apps/api/tests/integracion/gestion/whatsapp-avisos.test.ts`. Modify `app.ts`, `modules/recordatorios/ejecutar.ts`, `packages/shared/src/auditoria*` (acciones nuevas).

**Produces:**
- `GET /v1/whatsapp/avisos`: devuelve `hub.challenge` solo con la clave correcta. `POST`: cuerpo crudo de hasta 3 MB, 401 sin firma válida, 200 a lo que no interesa, 5xx solo si falló la base. Límite holgado por IP, como el de Mercado Pago.
- Entregas: por `biz_opaque_callback_data` (id del recordatorio, comprobado contra el gimnasio del número) o `prueba:<id de la cuenta>`. `delivered` y `read` ponen `entregado_en` y borran `fallo_entrega`; `failed` pone `fallo_entrega` solo si no hay entrega. Una fila que ya pasó a correo no se toca. **No se guarda la lectura.**
- `reencolarNoEntregados(prisma, gimnasioId, ahora)`, al inicio de cada gimnasio en la tarea: enviado por WhatsApp con `fallo_entrega` → `pendiente` con canal correo si lo aceptó; si no, `fallido`.
- BAJA: texto que, sin espacios, tildes, mayúsculas ni signos, es `baja`. Quita `acepta_whatsapp` a los socios de ese gimnasio con ese celular, con auditoría `socio.baja_whatsapp` sin teléfono.
- Cuenta: mensajes aprobados, rechazados, pausados o cambiados de categoría; cuenta restringida; conexión cortada desde el celular (apaga, borra la clave y avisa al administrador).

- [ ] **Step 1: pruebas que fallan:** firma ausente, falsa y sobre un cuerpo alterado; número desconocido; aviso repetido, en desorden y de otro gimnasio; entrega mientras la fila está `enviando`; falla tardía → correo en la pasada siguiente, y no si pagó o si no aceptó correo; "BAJA", "baja." y "quiero darme de baja" (este último no); número compartido y dos gimnasios; mensaje entrante cualquiera no deja rastro en la base ni en los registros; un lote con un elemento malo procesa el resto; mensaje que pasa a `MARKETING` deja de usarse.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** esas pruebas y las de la Task 3 → PASS.
- [ ] **Step 5:** commit `feat(whatsapp): entregas, fallas y BAJA`.

### Task 5: Conectar, probar, encender y desconectar (API)

**Files:** Create `apps/api/src/modules/whatsapp/cuenta.ts`, `rutas-cuenta.ts`, `packages/shared/src/esquemas/whatsapp.ts` y su prueba, `apps/api/tests/integracion/gestion/whatsapp-cuenta.test.ts`. Modify `app.ts`, `config/env.ts` (`CONECTAR_URL`, por defecto `https://conectar.corexa.cl`), `modules/cobro-en-linea/cuenta.ts` (sacar `crearState` y `leerState` a un módulo común, con el ámbito `whatsapp`).

**Produces,** en `/v1/whatsapp`, con `whatsapp.configurar`, sin soporte y con la función en el plan (salvo `estado`):
- `GET /estado` → `{ incluida, disponible, conectada, numero, encendida, problema, mensajes: { aprobados, total, rechazados }, prueba: 'falta' | 'enviada' | 'entregada', mes: { entregados, noLlegaron } }`.
- `POST /conexion` → `{ url }`: `CONECTAR_URL/#<state>`, de un solo uso y 10 minutos.
- `POST /conexion/vuelta` `{ state, code, wabaId, phoneNumberId }`: exige que el `state` sea de ese usuario y gimnasio; canjea; comprueba con Meta que el número es de esa cuenta; suscribe; registra el número solo si no está en la app del celular; guarda cifrado; crea los mensajes que falten y adopta los que ya existan.
- `POST /prueba` `{ celular }`: manda `corexa_por_vencer_v1` con datos de ejemplo, máximo 5 por hora. No guarda el celular. Entregada, limpia `problema`.
- `PUT /encendida`, `DELETE /conexion` (desuscribe y borra la clave aunque Meta no responda).
- Auditoría de conectar, encender, apagar y desconectar.

- [ ] **Step 1: pruebas que fallan:** el recorrido completo; `state` vencido, repetido, de otro usuario y de otro gimnasio; número que no es de la cuenta; número ya usado por otro gimnasio; falla de Meta a mitad de camino no deja una conexión a medias y se puede repetir; dos gimnasios con la misma cuenta; encender sin prueba o sin mensajes aprobados → 409; staff, entrenador y soporte → 403; plan sin la función; la sexta prueba → 429; ninguna respuesta lleva la clave.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** esas pruebas, `cobro-cuenta` y `pago-corexa-cuenta` → PASS.
- [ ] **Step 5:** commit `feat(whatsapp): conectar y encender el WhatsApp del gimnasio`.

### Task 6: Página de conexión y Configuración

**Files:** Create `apps/conectar/` (HTML, CSS y un script propio, `cloudflare.config.ts`, pruebas), `apps/admin/src/app/(panel)/configuracion/whatsapp/conectado/page.tsx`, `apps/admin/src/components/whatsapp/*`, `apps/admin/e2e/whatsapp.spec.ts`. Modify `configuracion/page.tsx`, `pnpm-workspace.yaml` si hace falta.

- `apps/conectar`: abre la ventana de Meta solo al apretar `Conectar con Facebook`; vuelve siempre a la dirección fija del panel, con los datos en el fragmento (`#`), que no viaja a ningún servidor. CSP que admite solo el programa de Facebook, sin analítica, `noindex` y `no-referrer`. Identificadores públicos de Meta como constantes de compilación.
- El panel borra el fragmento de la dirección antes de llamar a la API.
- Tarjeta de Configuración como en la §4 del diseño, con lo que el gimnasio debe saber (§8) **antes** del botón de conectar. Sin la función: `Disponible en el plan Pro`. Con `apagado`: no aparece.

- [ ] **Step 1: E2E que falla,** en escritorio y celular con el proveedor simulado: conectar, ver los mensajes aprobados, prueba, encender, problema de tarjeta con su texto, desconectar; cancelar en Meta vuelve sin error; el fragmento no queda en la dirección; staff no ve la tarjeta; sin desplazamiento horizontal a 360 px.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** ese archivo, los de Configuración y cobro en línea, y las pruebas de `apps/conectar` → PASS.
- [ ] **Step 5:** commit `feat(whatsapp): conexión y configuración en el panel`.

### Task 7: Ficha, Morosos, superadmin y permiso del socio

**Files:** Modify `packages/shared/src/esquemas/gestion.ts`, `modules/morosos/consultas.ts`, `modules/socios/detalle.ts`, `modules/plataforma/*` (detalle del gimnasio), `modules/avisos-corexa/resumen.ts`, `apps/admin/src/app/(panel)/morosos/page.tsx`, la ficha, `components/gimnasios/*`, `formulario-socio.tsx`, `datos-socio/formulario.tsx`, y sus pruebas.

- `ultimoRecordatorio` suma `entrega: 'entregado' | 'no_llego' | null`. La ficha hoy no muestra el último aviso: se agrega con el mismo dato que Morosos. Textos: `WhatsApp · entregado`, `WhatsApp · no llegó`.
- Superadmin: `Conectado`, `Encendido` y el problema; nunca número ni claves. El resumen diario suma `Gimnasio Ejemplo: Meta no pudo cobrar los mensajes de WhatsApp.` y uno por cada problema.
- Casilla: `Acepta recibir avisos de <gimnasio> por WhatsApp` en la ficha y `Acepto recibir avisos de <gimnasio> por WhatsApp` en "Actualiza tus datos".

- [ ] **Step 1: pruebas que fallan** de cada texto, del resumen y de que el superadmin no recibe el número. **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** esas pruebas, `morosos`, `avisos-corexa*` y `datos-socio*` → PASS.
- [ ] **Step 5:** commit `feat(whatsapp): entrega visible y permiso con el nombre del gimnasio`.

### Task 8: Documentación y verificación final

**Files:** Modify `README.md` (**WhatsApp automático**: variables, trámite en Meta paso a paso, publicar `conectar.corexa.cl`, encender, probar, apagar), `CLAUDE.md` (solo Estado del proyecto), la especificación.

- [ ] **Step 1:** documentación, con las pruebas a mano de la §11 y lo que sigue sin confirmar de la §13.
- [ ] **Step 2:** lint, tipos, unitarias, integración completa, `db:drift`, E2E completo, build y formato → en verde.
- [ ] **Step 3:** revisión de la rama completa y correcciones.
- [ ] **Step 4:** commit `docs: WhatsApp automático`. Subir la rama y abrir el PR si el usuario lo autoriza, sin fusionarlo.
