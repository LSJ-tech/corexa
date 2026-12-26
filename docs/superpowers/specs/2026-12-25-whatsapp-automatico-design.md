# WhatsApp automático — diseño (2026-12-25)

Estado: **aprobado por el usuario el 2026-12-25**, con las recomendaciones de la §15. El camino de conexión (COREXA autorizada por Meta) lo eligió el mismo día. **Construido y apagado.** La §16 lista lo que cambió al construirlo: donde contradiga a otra sección, manda la §16.

## 1. Para qué

Que los avisos de cobranza que hoy salen por correo lleguen solos por WhatsApp, desde el número de cada gimnasio.

**Sirve si** el socio que lo aceptó recibe el aviso a tiempo, desde un número que reconoce, y el gimnasio no tiene que hacer nada cada día.

**No es:** un chat dentro de COREXA, un robot que conversa ni una herramienta para mandar promociones.

**Fallaría si** le escribiera a alguien que no aceptó, si COREXA guardara las conversaciones del gimnasio, o si un problema con Meta dejara a los socios sin aviso y sin que nadie se entere.

## 2. Lo que hay hoy

- La tarea diaria ya elige WhatsApp y después correo, gimnasio por gimnasio, con permiso del socio, horario de 9 a 21, sin repetir avisos y con un máximo de tres a los morosos.
- El envío por WhatsApp está escrito, pero para **un solo número para toda la plataforma**, apagado y nunca probado con Meta.
- **Da por enviado un mensaje cuando Meta lo recibe.** Si después no se puede entregar (por ejemplo, el número no tiene WhatsApp), COREXA no se entera y el socio queda sin aviso.
- El enlace para pagar va en el correo y no en WhatsApp.

## 3. Caminos

| | Qué es | A favor | En contra |
| --- | --- | --- | --- |
| **A (elegido)** | COREXA como proveedor autorizado por Meta (_Tech Provider_): el gimnasio conecta su número con un botón | Meta le cobra directo al gimnasio; permite seguir usando el número en el celular | Meta exige una empresa verificada y revisar la aplicación |
| B | Cada gimnasio crea su aplicación en Meta y se copian sus claves | No depende de la autorización | Engorroso; el número deja de servir en el celular; Meta describe esas claves para datos propios, no para un tercero |
| C | Un intermediario ya autorizado | Ahorra parte del trámite | Otro proveedor con los datos de los socios, y su costo |

## 4. Lo que ve cada uno

### El administrador: Configuración → WhatsApp

Solo el administrador conecta, enciende y desconecta, igual que con Mercado Pago. Antes de conectar, la página explica en simple: qué se manda, que Meta cobra por mensaje a la tarjeta del gimnasio, y qué cambia en su WhatsApp (§8).

```
  WhatsApp del gimnasio                     Conectado
  +56 9 XXXX XXXX · Gimnasio Ejemplo

  ✓ Número conectado
  ✓ Mensajes aprobados por Meta (7 de 7)
  ○ Mensaje de prueba            [ Enviarme una prueba ]
  ○ Encender los avisos          (falta la prueba)

  Este mes: 84 entregados · 3 no llegaron
  [ Desconectar ]
```

- Los pasos se hacen en orden. **No se puede encender** sin los mensajes aprobados y una prueba recibida.
- La cuenta de mensajes entregados es del mes. No se muestra un monto: la tarifa la pone Meta y cambia; hay un enlace a su página de precios.
- Si algo falla, dice qué hacer: "Meta no pudo cobrar tu tarjeta. Revísala en Meta; mientras tanto los avisos salen por correo."

### El socio

Recibe el mensaje desde el número del gimnasio. Si el gimnasio tiene cobro en línea, trae el botón **Pagar**. Si responde **BAJA**, no recibe más avisos por WhatsApp.

### Recepción

En la ficha y en Morosos, el último aviso dice "WhatsApp · entregado", "WhatsApp · no llegó" o el motivo por el que no salió. Los botones manuales de WhatsApp siguen igual.

### El superadmin

- En la página del gimnasio: conectado o no, encendido o no, y el problema si lo hay. Nunca las claves ni los mensajes.
- El resumen diario de fallas suma los gimnasios con problemas en WhatsApp.

## 5. Qué se envía

Los cuatro avisos de hoy, con textos propios para WhatsApp. **Hay que cambiarlos:** Meta cobra más caro lo que suena a promoción, y frases como "¡Te esperamos!" o "Renuévalo para seguir entrenando" pueden caer ahí. Los del correo no cambian.

| Aviso | Texto propuesto |
| --- | --- |
| Por vencer | Hola {{1}}, tu plan en {{2}} vence el {{3}}. Si ya lo renovaste, ignora este mensaje. |
| Vencido | Hola {{1}}, tu plan en {{2}} venció el {{3}}. Si ya pagaste, ignora este mensaje. |
| Moroso | Hola {{1}}, tienes pendiente la renovación de tu plan en {{2}}, vencido el {{3}}. Si ya pagaste, ignora este mensaje. |
| Pago recibido | Hola {{1}}, recibimos tu pago de {{2}}. Tu plan queda vigente hasta el {{3}}. ¡Gracias! |

- Al pie de los cuatro: "Responde BAJA para no recibir más avisos."
- Los tres primeros tienen además una versión con el botón **Pagar** (`app.corexa.cl/pagar/<código>`). En total son **7 mensajes** que COREXA crea sola en la cuenta del gimnasio y Meta revisa, en hasta 24 horas.
- Si Meta cambia uno a "promoción", ese deja de enviarse por WhatsApp y sale por correo, para no cobrarle de más al gimnasio sin avisar.
- Un texto nuevo es un mensaje nuevo con otra versión en el nombre: el anterior sigue en uso hasta que Meta apruebe el siguiente.
- **Siguen a mano:** rescate, carnet y todo lo demás. Rescate, además, sería promoción para Meta.

## 6. Cómo funciona

### Conectar

1. El administrador aprieta "Conectar WhatsApp". La API crea un permiso de un solo uso, de 10 minutos, ligado a su gimnasio.
2. Se abre `conectar.corexa.cl`, una página aparte y sin datos de nadie, que carga la ventana de Meta. **Va separada** porque exige un programa de Facebook, y dentro del panel ese programa tendría a su alcance la sesión del administrador.
3. El administrador entra con su cuenta de Facebook, elige su número y vuelve al panel.
4. La API cambia de inmediato el código de Meta (dura 5 minutos) por la clave del gimnasio, comprueba que el número es de esa cuenta, la guarda cifrada, se suscribe a los avisos de entrega y crea los 7 mensajes.
5. El gimnasio agrega su tarjeta en Meta. **COREXA nunca la ve.**

Un número sirve para un solo gimnasio de COREXA.

### Enviar

La tarea diaria no cambia de reglas; cambia de dónde saca el número y la clave: los del gimnasio que está procesando. WhatsApp se usa si el plan incluye la función, el gimnasio la encendió, la cuenta no tiene problemas, el mensaje está aprobado y el socio aceptó y tiene celular. Si no, sale por correo, como hoy.

**Al encender no se manda nada atrasado:** solo los avisos que correspondan desde ese día.

### Saber si llegó

Meta avisa a `POST /v1/whatsapp/avisos` si cada mensaje se entregó o falló. Si falló y el socio aceptó correo, el aviso vuelve a la fila y sale por correo en la siguiente pasada, solo si todavía corresponde. Los avisos repetidos o desordenados de Meta no cambian un resultado ya final.

### Cuando algo falla

Hoy se decide por el número de respuesta HTTP. Pasa a decidirse por el código de error de Meta:

| Problema | Códigos | Qué hace COREXA |
| --- | --- | --- |
| Del socio: no tiene WhatsApp o no se le puede entregar | 131026, 131049 | Correo |
| De ritmo: demasiados mensajes juntos | 130429, 131056, 80007, HTTP 429 | Queda pendiente, sin gastar un intento. **Corrige** el aviso que hoy se puede perder |
| De la cuenta: tarjeta, clave vencida o cuenta restringida | 131042, 190, 131031, 368, 131048 | Deja de usar WhatsApp en ese gimnasio, sigue por correo y avisa por correo al administrador, una vez por problema |
| Del mensaje: no existe, pausado o deshabilitado | 132001, 132015, 132016 | Ese tipo sale por correo; los demás siguen |
| Dudoso: Meta no respondió | sin respuesta, 5xx | Igual que hoy: sale por correo, y el socio podría recibirlo dos veces |

Quien solo aceptó WhatsApp queda "pendiente" mientras la cuenta tenga problemas, y su aviso sale al resolverse si todavía corresponde.

**Tope:** 200 socios por gimnasio en 24 horas. Meta permite 250 a una cuenta nueva; el margen queda para lo que el gimnasio escriba. Los demás salen por correo o al día siguiente.

### Responder BAJA

Si el mensaje dice solo "baja" (con o sin mayúsculas o punto), se quita el permiso de WhatsApp a los socios de ese gimnasio con ese celular, y queda en la auditoría. Si dos familiares comparten el número, vale para ambos. Recepción lo puede volver a activar si el socio lo pide.

### Desconectar

Desde el panel, COREXA deja de recibir avisos de Meta y borra la clave. Si el gimnasio corta desde su celular, Meta avisa y COREXA lo apaga y le escribe al administrador. **Bajar a Básico** apaga el envío sin borrar la conexión.

## 7. Datos y seguridad

- **`cuentas_whatsapp`**, una por gimnasio: cuenta y número en Meta, número visible, clave cifrada, si está encendida, problema actual, quién la conectó y cuándo. Mismo cifrado que Mercado Pago, con una clave propia.
- **`mensajes_whatsapp`**, los 7 por gimnasio: nombre, versión, categoría, estado y motivo de rechazo.
- **`recordatorios`** suma cuándo se entregó. **No se guarda si el socio lo leyó:** no hace falta para cobrar.
- Todo con `gimnasio_id` y RLS. La clave no sale nunca por la API, los registros ni la auditoría.
- Los avisos de Meta llegan a una sola dirección. **La firma es obligatoria:** sin ella, o si no calza, se rechazan. El gimnasio sale del número que recibió el mensaje, con una función mínima de la base como las que ya existen.
- **Las conversaciones no se guardan.** Si el gimnasio usa el mismo número en su celular, Meta también le manda a COREXA lo que escriben sus clientes. COREXA mira solo si dice "baja" y descarta el resto sin registrarlo. No pide el historial ni los contactos.
- Función de plan nueva, `whatsapp_automatico`, revisada en el servidor.
- Se eliminan `WHATSAPP_TOKEN` y `WHATSAPP_PHONE_NUMBER_ID`. Entran las de la aplicación de Meta, solo en Render, y en la API y la tarea diaria.

**Encenderlo exige cuatro cosas:** `WHATSAPP_MODO=real`, la función en el plan, el número conectado y el interruptor del administrador. **Al publicar queda apagado.** En desarrollo y pruebas nunca se envía nada real.

## 8. Lo que el gimnasio tiene que saber

- **Costo:** Meta cobra por mensaje entregado, directo a su tarjeta. Un sitio externo muestra unos $18 por aviso en Chile desde octubre de 2026; **falta confirmarlo en la tarifa oficial**. Con ese valor, 300 avisos al mes serían unos $5.400.
- **Mismo número en el celular y en COREXA:** Meta lo permite con WhatsApp **Business** (no el personal) desde la versión 2.24.17. Se pierden las listas de difusión y los mensajes temporales, y hay que abrir la aplicación al menos cada 14 días, más o menos.
- **Si no se puede en Chile,** el gimnasio necesita un número solo para los avisos, y nadie leería lo que respondan. En ese caso el pie diría además "Este número no recibe consultas".

## 9. Permiso de los socios

Meta exige que la persona haya aceptado y que sepa el nombre del negocio que le escribe. COREXA ya guarda si aceptó y cuándo. Cambia el texto de la casilla, en la ficha y en "Actualiza tus datos": "Acepto recibir avisos de **Gimnasio Ejemplo** por WhatsApp".

Los permisos cargados desde Excel los declaró el gimnasio, que responde por ellos según los términos vigentes.

**Para la revisión legal**, sin tocar todavía los textos ni `VERSION_TERMINOS`: los términos y el aviso de privacidad ya mencionan WhatsApp y Meta. Falta sumar cómo darse de baja respondiendo, y que COREXA recibe los mensajes entrantes y los descarta.

## 10. Etapas

1. **Número por gimnasio:** datos, función de plan, los 7 mensajes, errores por código y tope diario.
2. **Avisos de Meta:** entrega, fallas, BAJA y cambios en la cuenta.
3. **Conexión y panel:** `conectar.corexa.cl`, Configuración, ficha, Morosos, superadmin y resumen de fallas.
4. **Autorización de Meta:** la hace el usuario (§12), con los videos que salen de las etapas anteriores.
5. **Piloto:** un número propio en el gimnasio de prueba, después un gimnasio real.

Las etapas 1 a 3 se construyen y publican apagadas, sin esperar a Meta.

## 11. Pruebas

Con respuestas simuladas: cada error de la tabla; entrega repetida, desordenada y de otro número; firma ausente y falsa; respaldo por correo tras una falla tardía, y que no salga si ya pagó; BAJA con número compartido y en dos gimnasios; permiso de conexión vencido, repetido y de otro gimnasio; pasar a Básico; tope diario; aislamiento entre gimnasios y roles; que ningún registro lleve teléfonos, claves ni textos; E2E del panel en escritorio y celular.

**A mano, antes de un gimnasio real:** conectar, recibir los 7 mensajes, tocar Pagar, responder BAJA, escribir desde el celular con el mismo número y desconectar.

## 12. Lo que tiene que hacer el usuario

1. Tener la empresa lista para verificarla en Meta. No encontré que acepte a una persona natural.
2. Crear la cuenta de empresa y la aplicación en Meta, y verificar la empresa.
3. Pedir los dos permisos de WhatsApp, con dos videos: un mensaje enviado desde COREXA y la creación de un mensaje.
4. Completar la verificación de acceso como proveedor.
5. Dar el OK para agregar la función al plan Pro.

No encontré plazos oficiales de Meta para estos pasos.

## 13. Por confirmar con Meta antes de la etapa 5

- Que el mismo número en el celular y en COREXA funcione en Chile. La documentación leída no menciona países.
- La tarifa oficial de Chile.
- Si obliga a sincronizar contactos e historial al conectar. **Si obliga, hay que volver a decidir** el uso del mismo número, por privacidad.
- Si se puede probar con un número de prueba antes de verificar la empresa.
- Cuánto dura la clave de cada gimnasio y qué código llega al pasar el tope diario.
- Si acepta el pie con "Responde BAJA" en este tipo de mensajes.

## 14. Lo que no incluye

Leer o responder conversaciones desde COREXA, promociones, rescate automático, mensajes escritos por el gimnasio, confirmar la baja con otro mensaje y mostrar el gasto en pesos.

## 15. Decisiones para el usuario

1. **¿WhatsApp primero y correo de respaldo?** Recomiendo que sí. La alternativa es al revés: gratis, pero se lee menos.
2. **¿El "pago recibido" también por WhatsApp?** Recomiendo que sí: evita la pregunta "¿llegó mi pago?", y cuesta un mensaje por pago.
3. **¿Los textos nuevos de la §5?** Recomiendo aprobarlos: son más secos, pero evitan la tarifa de promoción.
4. **¿Solo en Pro?** Recomiendo que sí, como ya estaba decidido.

Aprobadas las cuatro recomendaciones el 2026-12-25.

## 16. Precisiones al construirlo (2026-12-26)

**Número y mensajes**

- **Se parte con un número aparte, solo para avisos** (decidido por el usuario el 2026-12-25). Con el mismo número del celular (_coexistence_), Meta pide sincronizar los contactos y el historial en 24 horas, y COREXA no los quiere recibir (§3, §8 y §13).
- "Este número no recibe consultas." va en el cuerpo y no en el pie: Meta limita el pie a 60 caracteres.
- El mensaje de un tipo sin aprobar sale por correo. La versión con botón cae a la simple si solo esa está aprobada.

**Conexión**

- El PIN del número lo crea COREXA y se guarda cifrado **antes** de registrarlo. Al desconectar se borra la clave y **el PIN se conserva**: sin él, Meta no deja volver a registrar el mismo número. Precisa la §6 (Desconectar).
- Los 7 mensajes se crean después de guardar la conexión. Si Meta falla en ese paso, la conexión queda y "Revisar mensajes" los completa.
- Reconectar el mismo número conserva el interruptor y la prueba; con otro número se parte de cero.
- Al desconectar, COREXA deja de recibir avisos de esa cuenta de Meta solo si ningún otro gimnasio conectado la usa.
- Desconectar no exige la función en el plan: un gimnasio en Básico también puede borrar su clave.
- Los avisos de Meta sobre la tarjeta o la cuenta que llegan después del envío también marcan el problema.

**Panel**

- Encender exige los 7 mensajes aprobados y la prueba **entregada**. Uno que Meta pasó a promoción cuenta como aprobado y sale por correo.
- Con el servicio apagado en la instalación, la tarjeta no aparece, para no ofrecer algo que no existe.
- En la §4 no se muestra ningún monto: hay un enlace a la tarifa de Meta.
- `conectar.corexa.cl` no se agrega a `CORS_ORIGINS` y su política de seguridad no le permite llamar a la API.

**BAJA (§6)**

- COREXA guarda cuándo la pidió el socio. Recepción solo puede volver a marcar WhatsApp confirmando que él lo pidió, y un envío de "Actualiza tus datos" anterior a la BAJA no lo reactiva.
- Vale aunque el gimnasio esté suspendido o desconectado, y si llega a un número que tuvo antes. Un número que pasó a otro gimnasio cuenta solo para el que lo conectó último.
- Una BAJA o un corte que Meta repita tarde no quita un permiso ni una conexión posteriores.
- Al eliminar los datos de un socio se borra también el identificador del mensaje de Meta, que lleva su teléfono codificado.

**Trámite (§12)**

- El punto 4 ya no corre: Meta retiró la verificación de acceso el 2026-10-09. Siguen la verificación de la empresa y App Review.
- La aplicación pide enlaces públicos a la política de privacidad, los términos y la eliminación de datos. COREXA todavía no los tiene.

**Sin confirmar con Meta (se suma a la §13).** Todo se construyó con su documentación y respuestas simuladas:

- Enviar: que acepte `biz_opaque_callback_data` en la raíz y si lo devuelve cuando falla; la forma del botón al enviar.
- Conectar: volver a registrar un número con su PIN; reemplazar un PIN desconocido (error 133005); el límite de 10 registros por número en 72 horas; las páginas de `phone_numbers`; la respuesta al dejar de recibir avisos (`DELETE subscribed_apps`).
- La ventana: los orígenes que permite la política de seguridad de `apps/conectar`; que acepte el dominio con `no-referrer`; el idioma `es_LA`; la versión de los datos de la sesión (`sessionInfoVersion`); que funcione en Safari y iPhone.
- Mensajes: qué responde al crear uno que ya existe; los valores de `rejected_reason`.
- Avisos: el tamaño máximo (se aceptan 3 MB); la firma con tildes y eñes; qué identificador trae `ACCOUNT_DELETED`. `ACCOUNT_OFFBOARDED` se ignora.
- La clave: si se puede pedir una que no venza. Con una de 60 días, cada gimnasio tendría que volver a conectarse.

## Fuentes

Documentación de Meta, leída el 2026-12-25 en `developers.facebook.com/documentation/business-messaging/whatsapp/`: `pricing`, `messaging-limits`, `solution-providers/overview`, `solution-providers/get-started-for-tech-providers`, `embedded-signup/implementation`, `embedded-signup/onboarding-customers-as-a-tech-provider`, `embedded-signup/onboarding-business-app-users`, `templates/components`, `templates/template-categorization`, `webhooks/create-webhook-endpoint`, `support/error-codes` y `getting-opt-in`. El valor por mensaje viene de `useinvent.com/whatsapp-pricing/chile`, que no es oficial.
