# Pago en línea del socio con Mercado Pago (enlace de pago)

Fecha: 2026-12-13 · Estado: **aprobado por el usuario el 2026-12-13**, con las decisiones de la §9 y la §12 (planes Básico y Pro)

## 1. Para qué

El gimnasio usa Mercado Pago. Queremos que un socio pueda pagar desde su celular, para que haya menos morosos y a quien ya debe le sea fácil ponerse al día.

**Se logra cuando:** un socio abre un enlace, ve lo que debe, paga, y su vencimiento se mueve sin que nadie en recepción haga nada.

## 2. Alcance

**Incluye**

- Conectar la cuenta de Mercado Pago de cada gimnasio.
- Un enlace de pago por socio, en los correos de aviso y en la ficha.
- Registro automático del pago cuando Mercado Pago lo confirma.
- Lista de cobros que alguien tiene que revisar.

**No incluye**

- Cobro automático mensual (etapa posterior).
- Comisión de Corexa sobre el pago.
- Devolver dinero desde Corexa (se hace en Mercado Pago).
- Abonos parciales de un mes.
- App del socio, ni el cobro de la suscripción a Corexa.

**Sería un fracaso si:** se registrara un pago sin confirmación de Mercado Pago, un mismo pago se aplicara dos veces, la plata pasara por Corexa, o se pudiera averiguar quién debe sin tener su enlace.

## 3. Restricciones

- Las reglas de cobro no cambian: meses atrasados en orden, el moroso paga precio del plan y pierde el especial (CLAUDE.md §9).
- Aislamiento por gimnasio y RLS como en el resto (§6).
- El repositorio es público: ninguna credencial ni dato real en código, pruebas o documentos.
- El superadmin sigue sin ver cuánto cobra cada gimnasio.
- §19 dejaba fuera las integraciones de cobro: aprobar este diseño es la decisión que las abre, solo para el pago del socio.

## 4. Alternativas consideradas

| | Cómo es | A favor | En contra |
| --- | --- | --- | --- |
| **A. Enlace de pago (elegida por el usuario)** | El socio paga cuando abre el enlace (Checkout Pro) | Sirve para ponerse al día, admite varios medios, pocos estados que manejar | El socio tiene que acordarse |
| B. Cobro automático | Inscribe su tarjeta y se le cobra cada mes | Evita más la morosidad | Rechazos, bajas, cambios de precio; no todos quieren dejar la tarjeta |
| C. Enlace fijo creado a mano en Mercado Pago | El gimnasio pega su enlace y recepción anota el pago | Casi sin desarrollo | Monto a mano y nada se registra solo |

B queda como etapa 2 posible, cuando se sepa cuánta gente usa A.

## 5. Cómo lo ve cada uno

**El socio** abre `app.corexa.cl/pagar/<código>`. Sin clave ni RUT.

| Su situación | Qué ve |
| --- | --- |
| Al día | "Estás al día hasta el dd-mm-aaaa". No puede pagar (evita pagos por error) |
| Por vencer, vencido o moroso con un mes | Monto de la renovación y botón "Pagar" |
| Debe varios meses | Elige cuántos pagar (1 a N), con el total |
| Congelado, inactivo o sin plan | "Acércate a recepción" |
| Gimnasio sin cobro en línea | "El pago en línea no está disponible" |

Muestra solo el nombre de pila, el gimnasio, los meses y el monto. Al volver de Mercado Pago dice "Pago recibido", "Estamos confirmando tu pago" o "No se pudo cobrar".

**El administrador**

- Configuración → "Cobro en línea": botón "Conectar con Mercado Pago" e interruptor (apagado por defecto).
- Ficha del socio: "Copiar enlace de pago", "Generar enlace nuevo" (anula el anterior) y el WhatsApp manual incluye el enlace.
- Historial y Excel: el pago aparece con medio `link`, registrado por "Pago en línea".
- "Cobros en línea": lista con lo que hay que revisar y contador en el menú.

**Los avisos** por correo (por vencer, vencido, moroso) llevan un botón "Pagar" si el gimnasio tiene el cobro encendido.

**Límite conocido:** el enlace solo llega por correo a quien lo aceptó, o a mano por WhatsApp. Para que sirva, hay que completar correos y consentimientos.

## 6. Cómo funciona

1. **Conexión.** OAuth: Corexa tiene una aplicación en Mercado Pago y cada gimnasio la autoriza. Nadie copia claves. Los tokens se guardan cifrados (AES-256-GCM, clave en una variable de entorno), no salen por la API y se renuevan solos antes de vencer (duran 180 días). Si la renovación falla, el cobro se apaga y el administrador lo ve.
2. **Solo el administrador** conecta, desconecta o enciende. El usuario de soporte **no puede**, porque decide a qué cuenta llega la plata. Con pagos en curso (cobros sin confirmar que ya salieron a Mercado Pago, hasta 2 horas después de vencer) no se desconecta ni se cambia de cuenta.
3. **Al apretar "Pagar"** el servidor calcula el monto (con la misma función que usa recepción; el navegador nunca lo envía), guarda un *cobro* con el vencimiento y el plan de ese momento, y crea la preferencia en la cuenta del gimnasio. Dura 1 hora, sin medios que se pagan después (efectivo en caja), y no lleva datos personales del socio.
4. **Confirmación.** Llega el aviso de Mercado Pago. No se le cree al contenido: se consulta el pago a Mercado Pago con el token del gimnasio y se exige aprobado, mismo monto en CLP, misma referencia y misma cuenta.
5. **Aplicación.** Con la membresía bloqueada, si el vencimiento y el plan siguen como en el cobro, se usa `registrarPago` (la misma ruta que recepción): medio `link`, referencia = id de Mercado Pago. Eso mueve el vencimiento, deja el aviso de "pago recibido" y audita.
6. **Si algo cambió** (ya pagó en recepción, cambió de plan, se congeló) no se aplica: queda **por revisar** y el administrador decide si devuelve la plata en Mercado Pago o lo registra a mano.
7. **Si el aviso no llega**, se vuelve a consultar cuando el socio regresa a la página, en cada corrida de la tarea de recordatorios y con un botón "Revisar ahora". Al volver, la página manda el número de pago de la dirección solo como pista (se ignora si no es de ese cobro), y si la dirección dice aprobado nunca muestra "No se pudo cobrar".
8. **Con `PAGOS_MODO=apagado`** los avisos de pago reciben 503, para que Mercado Pago los repita.

### Devoluciones y contracargos

No se anula solo (solo se puede anular el último pago válido). El cobro queda por revisar y el administrador anula. Al anular un pago en línea, la ventana advierte que **eso no devuelve la plata**. Límite conocido: en un cobro que ya está por revisar o resuelto, Corexa no detecta una devolución o un contracargo posterior.

### Datos

- `cuentas_cobro` (una por gimnasio): id de vendedor, tokens cifrados, vencimiento, encendido, conectado por.
- `enlaces_pago` (uno activo por socio): código aleatorio, revocado en.
- `cobros_en_linea`: membresía, monto, periodos, vencimiento y plan base, estado (`creado`, `aplicado`, `rechazado`, `vencido`, `por_revisar`, `resuelto`), motivo, id de preferencia, id de pago (único), pago de Corexa.
- `pagos.registrado_por` pasa a admitir nulo, con un CHECK que lo permite solo con medio `link`. Desde el primer pago en línea la API no se puede volver a una versión anterior.
- Las tres tablas nuevas llevan `gimnasio_id` y RLS. Las rutas públicas buscan el código con funciones `SECURITY DEFINER` mínimas, como el cartel.
- Eliminar los datos de un socio revoca su enlace.

### Configuración

`PAGOS_MODO` (`apagado` por defecto, `fake`, `real`), `MP_CLIENT_ID`, `MP_CLIENT_SECRET`, `MP_WEBHOOK_SECRET`, `MP_CLAVE_CIFRADO`. Con `fake` no se llama a Mercado Pago (pruebas y desarrollo).

## 7. Etapas

1. Conectar la cuenta del gimnasio.
2. Enlace, página del socio y salida a Mercado Pago.
3. Confirmación, aplicación del pago y lista por revisar.
4. Botón en los avisos y enlace en la ficha y WhatsApp.

Cada etapa se prueba con el proveedor simulado; antes de abrirlo a socios se hace una prueba con cuentas de prueba de Mercado Pago y **un pago real pequeño**, devuelto después.

**Pruebas que no pueden faltar:** aviso repetido, dos avisos a la vez, pago en recepción entre medio, monto distinto, cuenta de otro gimnasio, enlace revocado, moroso con precio especial, aislamiento entre gimnasios.

## 8. Por confirmar en la documentación de Mercado Pago (antes de `PAGOS_MODO=real`)

**Nada de esto está confirmado** (2026-12-14). El sitio de Mercado Pago rechaza la lectura automática: el código se escribió con lo que se sabía y con búsquedas. Cada fila dice qué **supone** hoy; hay que confirmarlo en la documentación oficial o en la prueba con cuentas de prueba. Casi todo vive en `apps/api/src/modules/cobro-en-linea/mercado-pago.ts`.

| # | Punto | Estado | Lo que supone el código |
| --- | --- | --- | --- |
| 1 | Checkout Pro con preferencias o API de Orders | PENDIENTE | `POST /checkout/preferences` con el token del gimnasio, sin comisión de Corexa; la respuesta trae `id` e `init_point` |
| 2 | Campos de la preferencia | PENDIENTE | `items` (`title`, `quantity` 1, `unit_price`, `currency_id` CLP), `external_reference`, `notification_url`, `back_urls` (`success`, `pending`, `failure`), `auto_return: approved`, `binary_mode: true`, `expires`, `expiration_date_to` (ISO 8601), `payment_methods.excluded_payment_types` (`ticket`, `atm`). Sin `payer` |
| 3 | Parámetros al volver del pago | PENDIENTE | Mercado Pago agrega `external_reference`, `payment_id` y `status` (o `collection_status`) a la URL de vuelta. **Si no agrega ni `external_reference` ni el estado, la página de resultado diría "No se pudo cobrar"** aunque el pago esté hecho (el aviso o la tarea igual lo aplicarían) |
| 4 | Consultar un pago | PENDIENTE | `GET /v1/payments/{id}` trae `id`, `status`, `transaction_amount`, `currency_id`, `collector_id`, `external_reference`; 404 si no existe |
| 5 | Buscar por referencia | PENDIENTE | `GET /v1/payments/search?external_reference=` responde `results[]` con los mismos campos, y ahí están todos los intentos del cobro |
| 6 | Estados de un pago | PENDIENTE | `approved` aprobado; `pending`, `in_process`, `authorized` pendiente; `rejected`, `cancelled` rechazado; `refunded` devuelto; `charged_back` contracargo; cualquier otro, "otro". No se contempla el reembolso parcial |
| 7 | Forma del aviso y reintentos | PENDIENTE | `type` o `topic` = `payment` y el id en `data.id` (o `id` en el formato antiguo), en la URL o en el cuerpo. Con 200 no vuelve a avisar; con 5xx reintenta |
| 8 | Firma `x-signature` con el token de un vendedor | PENDIENTE | Manifiesto `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`, HMAC-SHA256 con el secreto de la aplicación. Se revisa solo si `MP_WEBHOOK_SECRET` está definida y el aviso trae la cabecera. **No definirla hasta comprobarlo** |
| 9 | OAuth: autorización | PENDIENTE | `https://auth.mercadopago.cl/authorization` con `client_id`, `response_type=code`, `platform_id=mp`, `state`, `redirect_uri`. Sin PKCE |
| 10 | OAuth: tokens y renovación | PENDIENTE | `POST /oauth/token` (JSON) con `client_id`, `client_secret` y `authorization_code` o `refresh_token`; responde `access_token`, `refresh_token`, `expires_in`, `user_id`. Se renueva cuando quedan menos de 7 días, y el refresh token usado puede dejar de servir |
| 11 | Cuentas de prueba | PENDIENTE | Se puede autorizar por OAuth una cuenta vendedora de prueba y pagar con una compradora de prueba |

## 9. Decisiones propuestas (confirmar al aprobar)

1. El precio en línea es el mismo que en recepción: **el gimnasio absorbe la comisión** de Mercado Pago. Confirmar con el dueño de Cosmos.
2. Un socio al día no puede adelantar pagos por el enlace.
3. El enlace no expira; se anula con "Generar enlace nuevo".
4. Los términos y el aviso de privacidad se actualizan para nombrar a Mercado Pago (sube `VERSION_TERMINOS`; conviene revisión legal).

## 10. Lo que tienen que hacer las personas

- **Desarrollador:** crear la aplicación de Corexa en Mercado Pago Developers y cargar las variables en Render.
- **Dueño del gimnasio:** tener la cuenta de Mercado Pago a nombre del negocio y autorizar la conexión.
- **Gimnasio:** completar correos y consentimientos de los socios.

## 12. Solo en el plan Pro (decidido el 2026-12-13)

Corexa se vende en dos planes comerciales (la mensualidad que el gimnasio le paga a DevQuad):

- **Básico:** todo lo que Corexa tiene hoy, sin límites nuevos. Cosmos queda aquí.
- **Pro:** el Básico más el cobro en línea. Más adelante sumará el cobro automático y el WhatsApp automático, que pagará cada gimnasio con su propio número.

Los precios se editan en Planes comerciales y no los fija el código (referencia: Pro $49.990 de lanzamiento y $59.990 completo, más IVA).

**Cómo funciona:**
- Cada plan comercial tiene una lista de **funciones extra** que marca el superadmin. Por ahora hay una sola: `cobro_en_linea`.
- El servidor la revisa antes de conectar Mercado Pago, encender el cobro, mostrar la página del socio o crear un cobro.
- Un gimnasio sin suscripción no tiene funciones extra.
- Si el gimnasio baja a Básico, el cobro en línea deja de funcionar sin borrar nada: los enlaces muestran "no disponible". Los cobros ya pagados se siguen confirmando y aplicando, porque la plata ya llegó.

**La aplicación de Mercado Pago** se crea a nombre de la SpA de DevQuad cuando exista. Si se cambia después, cada gimnasio tendría que volver a conectar su cuenta. Hasta entonces se trabaja con cuentas de prueba.

## 11. Queda a criterio de quien implemente

Nombres de rutas y módulos, forma de las pantallas (siguiendo el diseño actual del panel) y límites de solicitudes de las rutas públicas.

## 13. Términos: texto propuesto (pendiente de revisión legal)

**Sin aplicar.** Ni `apps/admin/src/legal/*` ni `VERSION_TERMINOS` se han cambiado. Si la revisión legal lo aprueba, se copia el texto, se sube `VERSION_TERMINOS` y todos los administradores vuelven a aceptar.

**Términos de uso — sección nueva, después de "4. Precio y pago": "Cobro en línea a los socios"**

> Si su plan lo incluye, el gimnasio puede cobrar a sus socios en línea con Mercado Pago, que actúa como el procesador de pagos del gimnasio. El gimnasio conecta su propia cuenta y autoriza a COREXA a crear los cobros y consultar su estado. El dinero llega directo a la cuenta del gimnasio: COREXA no lo recibe, no lo retiene y no cobra comisión por él. Las comisiones, plazos de abono, devoluciones y contracargos se rigen por las condiciones que el gimnasio tenga con Mercado Pago, y las devoluciones se hacen desde esa cuenta. COREXA guarda cifradas las credenciales de la conexión, y el gimnasio puede apagar el cobro cuando quiera, y desconectar su cuenta cuando no haya pagos en curso.
>
> COREXA registra el pago cuando Mercado Pago lo confirma. Lo que no pueda registrar solo queda señalado para que el gimnasio lo revise, y es el gimnasio quien decide si devuelve el dinero o lo registra.

**Términos de uso — "7. Proveedores y datos fuera de Chile"**, agregar a la lista de proveedores:

> …y, si el gimnasio activa el cobro en línea, Mercado Pago, que procesa los pagos de los socios.

**Aviso de privacidad — "Con quién se comparten"**, agregar:

> Si tu gimnasio cobra en línea y decides pagar así, el pago lo procesa Mercado Pago, el medio de pago de tu gimnasio. Corexa le envía el monto, el nombre del gimnasio y un código del cobro, no tu nombre, RUT, teléfono ni correo. Tus datos de tarjeta o cuenta los entregas directamente a Mercado Pago, que los trata según sus propias condiciones; Corexa no los ve.

**Para la revisión legal:**

- Qué es Mercado Pago respecto de los datos del pago (responsable por su cuenta, lo más probable, o encargado) y si hay que enlazar su política de privacidad.
- La dirección de vuelta que recibe Mercado Pago incluye el código del enlace de pago del socio.
- Si hace falta algo en la página de pago (por ejemplo, un enlace al aviso de privacidad: hoy no lo tiene).
- El precio en línea es el mismo que en recepción: el gimnasio absorbe la comisión.
