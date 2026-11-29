# Control y reporte de asistencia — diseño

Fecha: 2026-11-28. Pedido por el dueño de Gimnasio Cosmos (primer cliente). Diseño con Opus; se
implementa con Sonnet según `docs/actualizacion.md` §11 y el CLAUDE.md (reglas §6, §7 y §11).

## 1. Intención

Hoy los socios de Cosmos anotan su llegada en un libro. El dueño quiere eliminar el libro y saber
quién viene, cuándo y con qué frecuencia. Más adelante evaluará un torniquete. Por eso la primera
versión debe:

- Registrar el ingreso **sin que nadie de recepción intervenga**: a veces no hay nadie.
- Ser un paso hacia el torniquete y no un desvío: el lector del torniquete debe poder usar el
  mismo QR del socio y la misma ruta de la API.
- Avisar al dueño cuando entra alguien con el plan vencido, sin impedirle el paso (decisión del
  usuario: "dejarlo pasar y avisar").

## 2. Metas, no metas y anti-metas

**Metas**
- Registro por QR personal en una tablet fija en la entrada (modo "tablet de entrada").
- Registro manual desde el panel, como respaldo cuando el socio no trae su QR.
- Historial de ingresos en la ficha del socio.
- Reportes: por día, por hora, frecuencia por socio, socios que dejaron de venir y lista de
  ingresos con alerta; exportables a Excel.
- Indicador "Asistencias de hoy" y alerta "ingresos con deuda" en el Dashboard.

**No metas (esta versión)**
- Torniquete, lectores dedicados o control físico del acceso.
- Funcionar sin internet (la tablet necesita conexión).
- Varias sedes: Cosmos tiene una sola (confirmado por el usuario). No se agrega `sede_id`.
- App del socio, inicio de sesión del socio o QR en la pared que escanea el socio.
- Resumen diario por correo al dueño (espera a que se active la tarea diaria en Render de pago).
- Clases, reservas o aforo.

**Anti-metas (fallaría aunque funcione)**
- Que la tablet muestre datos personales o montos a quien esté mirando la pantalla.
- Que alguien con la tablet en la mano pueda ver socios, pagos o el panel.
- Que el registro de asistencia bloquee o retrase la entrada (debe responder en menos de un segundo
  en condiciones normales).
- Que un QR de un gimnasio sirva en otro.

## 3. Alternativas consideradas (elegidas por el usuario)

| | Alternativa | Resultado |
|---|---|---|
| A | Tablet en la entrada que lee el QR personal del socio | **Elegida**, con el registro manual como respaldo |
| B | QR fijo en la pared que el socio escanea con su celular | Descartada: sin cuenta de socio cualquiera marca por otro o desde su casa, y no sirve para el torniquete |
| C | Solo registro manual por recepción | Queda como respaldo; sola no resuelve "no hay nadie en recepción" |

También se evaluó un celular viejo o el computador de recepción con cámara web en vez de la tablet.
El usuario prefirió una tablet. El diseño funciona igual en cualquier equipo con cámara y navegador.

Socio vencido o moroso, elegido por el usuario: **entra, se registra con alerta y se avisa al
dueño**. Se descartaron "no registrar el ingreso" y "que lo configure cada gimnasio".

## 4. Decisiones

### 4.1 Modelo de datos (migración nueva)

**`socios.codigo_acceso`**: texto, `NOT NULL`, único global. Son 22 caracteres base64url con al menos
122 bits aleatorios. La migración no depende de `pgcrypto`, que no existe hoy en ninguna migración:
el valor por defecto y el relleno de los socios existentes salen de los bytes de
`gen_random_uuid()` (nativo de PostgreSQL) pasados a base64url. Un `CHECK` valida el formato. Se guarda en claro porque
la ficha debe poder volver a mostrarlo e imprimirlo. Es un secreto al portador, como una tarjeta de
acceso: quien lo tenga puede marcar por ese socio. Se mitiga regenerándolo.
`codigo_acceso_creado_en timestamptz` y `codigo_acceso_enviado_en timestamptz` (nulo hasta que se
envíe por correo; se vuelve nulo al regenerar el código). La aplicación puede actualizar la columna solo mediante la
regeneración (permiso por columna).

**El contenido del QR** es `CXA1:<codigo_acceso>`. El prefijo versiona el formato y permite
descartar enseguida un QR que no sea de COREXA. No lleva RUT, nombre ni id.

**`dispositivos_asistencia`** (tabla tenant, con RLS): `id`, `gimnasio_id`, `nombre` (por ejemplo,
"Tablet entrada"), `token_hash` (SHA-256 en hexadecimal, único), `creado_por`, `creado_en`,
`ultimo_uso_en`, `revocado_en`, `revocado_por`. Nunca se borra: se revoca.

**`asistencias`** (tabla tenant, con RLS, solo INSERT y SELECT para la aplicación, como
`auditoria`):
- `id` (uuidv7), `gimnasio_id`, `socio_id`.
- `membresia_id`, nulo si no tenía plan.
- `registrado_en timestamptz` (hora del servidor, nunca del equipo).
- `fecha date` (fecha de Chile del ingreso).
- `origen` (`tablet` | `recepcion`).
- `dispositivo_id`, nulo salvo en `tablet`.
- `registrado_por`, nulo salvo en `recepcion`.
- `estado_cobranza`: copia del estado en ese momento (`al_dia`, `por_vencer`, `vencido`, `moroso`,
  `congelado` o `sin_plan`).
- `alerta`: `con_deuda` (vencido o moroso), `congelado`, `sin_plan`, `inactivo` (solo en el
  registro manual) o nulo.

Restricciones: un CHECK que exige `dispositivo_id` con origen `tablet` y `registrado_por` con
origen `recepcion`, y llaves foráneas compuestas por gimnasio (el socio, la membresía y el
dispositivo son del mismo gimnasio). Índices: `(gimnasio_id, fecha)`,
`(gimnasio_id, socio_id, registrado_en DESC)` y `(gimnasio_id, alerta, fecha)` parcial donde
`alerta IS NOT NULL`.

Las asistencias no se editan ni se anulan en esta versión.

### 4.2 Autenticación de la tablet

- **Activación:** el administrador entra al panel **desde la misma tablet**, va a Asistencia y
  pulsa "Usar este equipo como tablet de entrada". Lo hace con su sesión normal y requiere el
  permiso nuevo `asistencia.dispositivos` (solo admin). La API crea el dispositivo, genera un token
  de 256 bits, guarda su hash y lo entrega **en una cookie HttpOnly**, nunca en `localStorage`
  (CLAUDE.md §7). Después el panel cierra la sesión del administrador en ese equipo y abre la
  pantalla de la tablet.
- **Cookie:** nombre `__Secure-corexa_tablet` en producción (`corexa_tablet` fuera de producción),
  con HttpOnly, Secure, `SameSite=Strict`, `Path=/v1/asistencia/tablet` y duración de 400 días (el
  máximo que aceptan los navegadores), renovada en cada uso. Las rutas de la tablet exigen además un
  `Origin` de `CORS_ORIGINS`, como el refresh (`verificarOrigen`).
- **Resolución del dispositivo:** con una función `SECURITY DEFINER` mínima,
  `dispositivo_por_token(hash)`, que devuelve `id` y `gimnasio_id` solo si no está revocado. Sigue
  el patrón de las funciones de login y refresh. Con eso se fija el contexto RLS del gimnasio para
  el resto de la transacción. El usuario del contexto es el que activó el dispositivo, solo para
  completar el contexto; la asistencia guarda `dispositivo_id` y no ese usuario. **La tablet es del
  gimnasio, no del administrador:** sigue funcionando aunque ese administrador se desactive o cambie
  de correo. Solo la detienen su revocación o la desactivación del gimnasio (hay prueba de ambos
  casos).
- **Alcance:** la cookie solo sirve en `/v1/asistencia/tablet/*`. Ahí solo se puede registrar un
  ingreso y consultar el estado del propio dispositivo. Ninguna otra ruta la acepta.
- **Revocar:** el administrador ve la lista de tablets (nombre, activada el, último uso) y puede
  desactivarlas. Una tablet revocada muestra "Esta tablet fue desactivada. Pide al administrador
  que la active de nuevo."
- **Si se desactiva el gimnasio,** sus tablets dejan de funcionar (la función también comprueba
  `gimnasios.activo`).

### 4.3 Registro desde la tablet

`POST /v1/asistencia/tablet/ingresos` con `{ codigo: string }` (el contenido completo del QR).

1. Si no empieza con `CXA1:` o no tiene el largo esperado, responde "Código no reconocido" sin
   consultar la base.
2. Busca el socio por `codigo_acceso` **dentro del contexto del gimnasio** (RLS). Un código de otro
   gimnasio no existe para esta tablet.
3. Si el socio está **inactivo**, no se registra. Responde "Acércate a recepción".
4. Calcula el estado con `v_estado_socios` y define la alerta según §4.1.
5. **Antirrebote:** si el mismo socio tiene un ingreso en los últimos **10 minutos**, no crea otra
   fila y responde igual que si lo hubiera creado, con `repetido: true`. Dos lecturas simultáneas
   se serializan con `pg_advisory_xact_lock` sobre el socio.
6. Inserta la asistencia y actualiza `ultimo_uso_en` del dispositivo.

**La respuesta que muestra la tablet** omite apellido, RUT y montos, y nunca usa la palabra
"moroso" en pantalla:

| Estado | Color | Texto |
|---|---|---|
| al día | verde | "¡Bienvenida, Camila!" |
| por vencer | verde | "¡Bienvenida, Camila! Tu plan vence el 30-12." |
| vencido / moroso | ámbar | "¡Bienvenida, Camila! Tu plan está vencido; pasa por recepción para renovarlo." |
| congelado / sin plan | ámbar | "¡Bienvenida, Camila! Pasa por recepción." |
| inactivo / no reconocido | gris | "No pudimos registrarte. Acércate a recepción." |

La pantalla vuelve a "Muestra tu código QR" a los 4 segundos. El texto usa el nombre de pila,
sin flexión de género ("¡Te damos la bienvenida, Camila!" si el implementador prefiere evitar
"Bienvenida/o"; queda a su criterio, siempre neutro).

**Límite de solicitudes:** 60 por minuto por dispositivo. No se auditan los ingresos uno por uno: la
fila de asistencia es el registro.

### 4.4 Pantalla de la tablet (`/tablet`, en el panel)

- Página de pantalla completa, sin menú, en orientación vertical u horizontal, con letras grandes,
  legible a un metro de distancia.
- Cámara frontal en vista previa continua y lectura de QR en el navegador. Primero
  `BarcodeDetector` (Chrome en Android) y, si no existe (Safari en iPad), una librería de lectura de
  QR. La elige el implementador, con estos criterios: funciona sin red, tiene mantenimiento activo,
  no tiene vulnerabilidades conocidas y es liviana. La decisión se registra en "Estado del
  proyecto".
- Si se niega el permiso de cámara o no hay cámara, muestra cómo habilitarla. No ofrece escribir el
  RUT (decisión: en la tablet no se escribe el RUT).
- Sin conexión, muestra "Sin conexión, intenta en un momento" y no guarda nada localmente.
- Se recomienda fijar la pantalla con las funciones del equipo (Fijar pantalla en Android, Acceso
  guiado en iPad). Se documenta en el README; no se programa.

### 4.5 Registro manual (recepción)

En la ficha del socio, el botón "Registrar ingreso" lo usan admin y staff (permiso nuevo
`asistencia.registrar`). Usa el mismo servicio (antirrebote incluido) con origen `recepcion` y
`registrado_por`. Queda auditado (`asistencia.registrar_manual`), porque lo hace una persona por
otra. Si el socio está inactivo, pide confirmar y, con la confirmación, lo registra con alerta
`inactivo`, que prevalece sobre las demás.

### 4.6 Entrega del QR al socio

- **En la ficha:** "Código de acceso" muestra el QR con el nombre del socio y el gimnasio, y el
  botón "Imprimir" abre una vista de tarjeta lista para imprimir (tamaño tarjeta de crédito). Lo
  usan admin y staff.
- **Por correo:** "Enviar QR por correo" en la ficha (siempre envía), y "Enviar QR a quienes no lo
  han recibido" en Asistencia (solo admin; solo socios con `codigo_acceso_enviado_en` nulo). Así,
  repetirlo otro día después de inscribir socios nuevos no duplica el correo a los demás: la
  idempotencia de Resend dura solo 24 horas. Solo a socios **activos con correo y `acepta_correo`**, el mismo criterio que la
  bienvenida. El correo lleva el QR como imagen PNG adjunta e incrustada, más el texto de uso. Por
  eso hay que extender `CorreoSimple` con adjuntos opcionales y adaptar `ResendCorreo` y el canal
  simulado. Clave de idempotencia: `qr:<socio_id>:<codigo_acceso>`, así que reenviar el mismo código
  no duplica el correo en Resend.
- **El envío masivo** se hace en segundo plano (`segundoPlano`), de a uno, **espaciado** para
  respetar el límite de Resend (máximo 2 por segundo). La pantalla informa cuántos se encolaron.
  El resultado se audita con cantidades (`asistencia.envio_qr_masivo`).
- **Regenerar el código** (admin y staff, auditado): invalida el QR anterior al instante. Se usa
  cuando un socio pierde su tarjeta o la presta.
- **Socio nuevo:** el correo de bienvenida existente agrega el QR adjunto cuando corresponde enviarlo.

### 4.7 Consultas, reportes y Dashboard

**Permisos** (en `packages/shared/src/permisos.ts`):

| Permiso | Roles |
|---|---|
| `asistencia.registrar` (manual, ver y regenerar el QR) | admin, staff |
| `asistencia.ver` (ingresos de hoy e historial del socio) | admin, staff |
| `asistencia.dispositivos` (activar y revocar tablets, envío masivo) | admin |
| Reportes y exportación | `reportes.ver` (admin) |

**Nueva sección "Asistencia"** en el grupo General del menú:
- **Hoy** (admin y staff): ingresos del día, el más reciente primero, con hora, nombre, origen y
  etiqueta de alerta. Se actualiza al volver a la pestaña o con un botón; no hace falta tiempo real.
- **Reportes** (admin), con rango de fechas (por defecto los últimos 30 días, máximo 366):
  1. Ingresos por día (barras, mismo estilo que el gráfico de ingresos del Dashboard).
  2. Ingresos por hora del día, de 0 a 23 en hora de Chile, como promedio de ingresos por hora en
     los días del rango con al menos un ingreso.
  3. Frecuencia: promedio de visitas por socio activo con al menos una visita, y la lista de socios
     ordenada por visitas.
  4. **Socios que dejaron de venir:** activos, con membresía no terminada y sin asistencias en los
     últimos 15 días, contando desde la fecha más tardía entre: la primera asistencia registrada en
     el gimnasio, el alta del socio y el inicio de su membresía. Así, el primer día de uso o un
     socio inscrito hace 3 días no aparecen. Se muestra la fecha de la última visita, o "Sin
     visitas" si no tiene.
  5. Ingresos con alerta en el rango.
- **Exportar a Excel** (admin): ingresos del rango con fecha, hora, socio, RUT, origen, estado y
  alerta. Mismo estilo que la exportación de socios y auditado con cantidades.
- **Tablets** (admin): lista y revocación, más el botón de activación descrito en §4.2.

**Ficha del socio:** "Asistencia" con las visitas de este mes y del mes anterior, y los últimos 20
ingresos.

**Dashboard:** el indicador "Asistencias de hoy" (ingresos del día, sin contar los rebotes) se suma
a la fila de indicadores. Mientras no haya ninguna asistencia registrada en el gimnasio, muestra
"Aún sin registros" en vez de 0, para no inventar un dato. En "Requiere tu atención" se agrega
"N ingresos con deuda hoy", con enlace a Hoy filtrado por alerta. Se amplía `esquemaResumenDashboard`.

### 4.8 Fechas y horas

`registrado_en` es la hora del servidor. `fecha` y la hora del reporte se calculan en
`America/Santiago` (`registrado_en AT TIME ZONE 'America/Santiago'`). Un ingreso a las 23:59 cuenta
para ese día; los cambios de horario no deben duplicar ni perder una hora en el reporte por hora.

## 5. Restricciones

- **Requisito para usarla en Cosmos:** la API en un plan pagado de Render (sin suspensión por
  inactividad), ya decidido junto con la base de pago antes del 27 de diciembre. En el plan gratis
  la primera lectura tras una pausa tardaría hasta un minuto. El antirrebote vive en la base, no en
  memoria.
- **Cabecera de cámara:** el panel envía hoy `Permissions-Policy: camera=()` en todas las páginas.
  Solo `/tablet` pasa a `camera=(self)`; el resto queda igual.
- **`eliminar_gimnasio_vacio()`** también borra las tablets del gimnasio (un gimnasio sin socios no
  tiene asistencias).

- Reglas de seguridad y aislamiento del CLAUDE.md (§6, §7 y §11): RLS con USING y WITH CHECK en
  las tablas nuevas, permisos mínimos por columna, sin DELETE y sin tokens en `localStorage`.
- Migración escrita a mano, sin pérdida de datos y aplicable desde cero; `pnpm db:drift` sin
  diferencias.
- Pruebas: aislamiento entre gimnasios para las tablas nuevas y para el código del QR; antirrebote
  con lecturas simultáneas; tablet revocada y gimnasio desactivado; permisos por rol; bordes de
  fecha y hora en Chile; E2E de activar la tablet, registrar con un QR y verlo en Hoy y en el
  Dashboard.
- SonarCloud en 0 avisos nuevos; `enSerie` para los recorridos secuenciales.
- Textos en español de Chile, sin términos técnicos y sin "moroso" en la pantalla pública.

## 6. Queda al criterio del implementador

- La librería de lectura de QR (con los criterios de §4.4) y la de generación del QR, una para el
  navegador (ficha y tarjeta) y otra para el servidor (PNG del correo). Si una sola sirve para
  ambos, mejor.
- El diseño visual de la pantalla de la tablet y de la tarjeta, con los tokens de marca existentes.
- La división en etapas y commits.
- El texto exacto de los correos y mensajes, respetando §4.3.

## 7. Pendientes conocidos (fuera de esta versión)

- Resumen diario por correo al dueño (cuando la tarea diaria esté activa).
- Integración con torniquete: usar la misma ruta con un dispositivo de tipo "lector".
- Guardar ingresos sin conexión en la tablet.
- Plazo de conservación de los registros de asistencia (Ley 21.719): definirlo con el cliente.
- Anular un ingreso registrado por error en recepción.

> **Cambio del 2026-11-29:** el QR en la pared (alternativa B) se construyó como complemento de la
> tablet. Ver `2026-11-29-asistencia-cartel-design.md`.
