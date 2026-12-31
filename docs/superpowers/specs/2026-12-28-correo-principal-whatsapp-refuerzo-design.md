# Correo como canal principal y WhatsApp como refuerzo (2026-12-28)

Pedido por el usuario: que los avisos lleguen por correo, que WhatsApp no repita lo mismo sino que
refuerce, y que quienes hoy no tienen marcado el permiso de correo pasen a recibir los avisos y se den
de baja ellos mismos. **Etapa A aprobada por el usuario el 2026-12-28; la etapa B espera la revisión
legal.**

Son dos etapas, porque la segunda depende de una respuesta legal y la primera no:

- **Etapa A:** correo como canal de los avisos, con un enlace para dejar de recibirlos, y WhatsApp como
  refuerzo. Todo sigue saliendo solo a quien dio su permiso.
- **Etapa B:** los avisos del plan y el comprobante de pago también a quien no ha dado permiso, como
  parte del servicio. **No se enciende sin el visto bueno legal** (§6).

## 1. Qué recibe el socio

Con los valores por defecto (3 días de aviso, 5 de gracia). El día 0 es el del vencimiento.

| Día | Canal | Mensaje |
| --- | --- | --- |
| −3 | Correo | Tu plan vence el … |
| 0 | **WhatsApp** | Hola Camila, tu plan en Gimnasio Ejemplo vence hoy. |
| +1 | Correo | Tu plan venció el … |
| +6 | Correo | Renovación pendiente (1 de 3) |
| +9 | **WhatsApp** | Hola Camila, la renovación de tu plan en Gimnasio Ejemplo sigue pendiente. Si ya pagaste, ignora este mensaje. |
| +13 y +20 | Correo | Renovación pendiente (2 y 3 de 3) |
| Al pagar | Correo | Comprobante del pago |

- Si paga, lo que falta no sale.
- Quien aceptó WhatsApp y no tiene correo, o pidió no recibir correos, recibe solo los dos WhatsApp.
- Quien no aceptó WhatsApp recibe solo los correos.
- Los correos no cambian de fecha respecto de hoy.
- A quien tiene el cobro automático activo no se le manda "vence hoy", igual que hoy no se le manda el
  correo previo.

### Límite de la cobranza

El artículo 37 de la Ley 19.496 permite por correo o mensaje hasta dos gestiones por semana, con dos
días de separación. Regla para **todo** aviso de deuda, sea correo o WhatsApp: al menos 3 días de
calendario desde el anterior y no más de 2 en 7 días. Vale en los dos sentidos: un WhatsApp atrasado
también hace esperar al correo siguiente.

| Días de gracia | Correos de deuda | WhatsApp |
| --- | --- | --- |
| 0 a 3 | +1, +4, +11, +18 | +8 |
| 4 | +1, +5, +12, +19 | +8 |
| 5 | +1, +6, +13, +20 | +9 |
| 6 o más (gracia = g) | +1, g+1, g+8, g+15 | g+4 |

Se simuló con 0 a 30 días de gracia, y sin que corra la tarea en cada uno de los primeros 12 días:
nunca se pasa del límite. El WhatsApp de deuda es uno por vencimiento y solo sale entre el primer y el
segundo correo de "renovación pendiente"; si no alcanzó, ya no sale. El de "vence hoy" sale ese día o
no sale. No cuentan los WhatsApp que recepción manda a mano, que COREXA no registra (ya anotado como
pendiente).

## 2. Dejar de recibir correos

- Al final de cada correo que depende del permiso: "Te llega este correo porque tienes un plan en Gimnasio Ejemplo.
  **No quiero recibir estos avisos**".
- El enlace abre una página con el nombre del gimnasio y un botón, "No recibir más avisos". Un toque y
  listo. No muestra el nombre del socio ni ningún dato.
- **Abrir el enlace no da de baja a nadie:** los antivirus y algunos correos abren los enlaces solos.
- Los correos llevan además el botón de baja propio de Gmail y otros programas de correo
  (`List-Unsubscribe` de un clic), que sí funciona sin abrir nada.
- La baja vale para los avisos del plan, el comprobante, la bienvenida, el carnet y la invitación al
  cobro automático. No detiene el aviso de que cambia el monto del cobro automático, que se le debe a
  quien se inscribió y va al correo que escribió ahí.
- No afecta a WhatsApp, que se detiene respondiendo BAJA.
- La ficha muestra "Pidió no recibir correos el dd-mm-aaaa". Recepción también puede anotarlo, y para
  volver a activarlo COREXA pide confirmar que el socio lo pidió, igual que con la BAJA de WhatsApp.
- **A quien ya había retirado su permiso** en recepción se le anota la baja desde el principio: se sabe
  por la auditoría de la edición de su ficha.

## 3. Cómo cambia WhatsApp automático

Sigue apagado (`WHATSAPP_MODO=apagado`); esto cambia lo que hará cuando se encienda.

- Hoy cada aviso sale por **un** canal: WhatsApp y, si falla, correo. Desde ahora cada tipo de aviso
  tiene su canal y no hay respaldo: el correo va por su lado, falle o no WhatsApp.
- Los 7 mensajes que Meta está revisando se reemplazan por 4: dos textos, con y sin el botón Pagar.

| Mensaje | Texto |
| --- | --- |
| `corexa_vence_hoy_v1` y `_pago_v1` | Hola {{1}}, tu plan en {{2}} vence hoy. Si ya lo renovaste, ignora este mensaje. Este número no recibe consultas. |
| `corexa_pendiente_v1` y `_pago_v1` | Hola {{1}}, la renovación de tu plan en {{2}} sigue pendiente. Si ya pagaste, ignora este mensaje. Este número no recibe consultas. |

  Los dos llevan el pie "Responde BAJA para no recibir más avisos.".
- Para encender WhatsApp en un gimnasio bastará con los dos mensajes simples aprobados. Los del botón
  se usan si están; antes se exigían los siete.
- **Ya no conviene apelar** los 4 mensajes que Meta pasó a Marketing: dejan de usarse. Los nuevos
  pueden correr la misma suerte. El código solo manda los que queden como Utilidad; si no queda
  ninguno, el gimnasio sigue con los correos, que son lo principal.
- A Meta le llegan menos datos: el nombre, el gimnasio y el código de pago del botón. Ya no van la
  fecha ni el monto.

## 4. Etapa B: avisos también a quien no dio permiso

- Un interruptor por gimnasio, "Avisos por correo a todos los socios", que **nace apagado** y solo
  maneja el superadmin. No se puede encender si el gimnasio no ha aceptado los términos vigentes.
- Encendido, reciben los avisos del plan y el comprobante de pago todos los socios activos con correo,
  **salvo quien pidió no recibirlos** (§2). La bienvenida, el carnet y la invitación al cobro
  automático siguen pidiendo permiso.
- **No se marca ningún permiso.** La ficha lo dice como es: "Los recibe como parte de su plan; no ha
  dado su permiso", distinto de "Aceptó el dd-mm-aaaa".
- En la importación, "No" en "Acepta correo" queda como baja y la celda vacía no.
- **Lo que no se puede saber:** en los socios ya importados, "No" y la celda vacía quedaron iguales. Lo
  mismo pasa con la casilla sin marcar en "Nuevo socio". Antes de encenderlo, el gimnasio revisa en la
  exportación a Excel quiénes tienen correo y no tienen permiso, y anota a los que dijeron que no.
- **Arranque gradual:** al encenderlo no sale una avalancha. Los avisos que ya se omitieron en este
  vencimiento no se repiten; los de "renovación pendiente" siguen cada 7 días.
- Antes hay que comparar los socios con correo con el cupo diario de Resend. El conteo que ve el
  superadmin pasa a incluir a estos socios.

## 5. Alternativas descartadas

- **Marcar el permiso a todos de una vez:** anotaría, con fecha, algo que nadie aceptó. Contradice el
  aviso de privacidad y los términos, y borra la diferencia con quien dijo que no.
- **Mandar lo mismo por los dos canales:** se pasa del límite de la cobranza y molesta.
- **WhatsApp solo si el correo no se abrió:** exige seguir quién abre los correos, un dato más que
  guardar y poco confiable.
- **Una sola etapa:** dejaría lo que hoy se puede hacer esperando una respuesta legal.

## 6. Para la revisión legal

Lo que dicen las normas, leído en LeyChile el 2026-12-28:

- **Ley 19.628, artículo 4 (la vigente):** el tratamiento de datos solo puede hacerse si la ley lo
  autoriza o el titular "consienta expresamente en ello". Tiene excepciones, y **ninguna menciona
  cumplir un contrato**.
- **Ley 21.719, artículo 13 letra c:** permite tratar datos sin consentimiento cuando es "necesario para
  la celebración o ejecución de un contrato entre el titular y el responsable". **Rige desde el 15 de
  octubre de 2027.**
- **Ley 19.496, artículo 28 B:** los correos promocionales deben decir cómo pedir que se suspendan, y
  desde esa solicitud quedan prohibidos.
- **Ley 19.496, artículo 37:** el límite de dos gestiones por semana. No dice nada de los recordatorios
  antes del vencimiento.
- **Proyecto de reglamento de cobranza, artículo 5 (sin publicar):** recordar el próximo vencimiento no es
  cobranza, pero solo se podrá hacer si el consumidor lo autorizó. Si se publica así, el correo previo al
  vencimiento seguiría pidiendo permiso en la etapa B.

Preguntas:

1. **Decide la etapa B.** Con la ley vigente, ¿puede el gimnasio mandar los avisos del plan y el
   comprobante a un socio que entregó su correo y no dio permiso expreso? Si no, la etapa B espera
   hasta el 15 de octubre de 2027, y mientras tanto el permiso se pide con "Actualiza tus datos".
2. El WhatsApp del día en que vence el plan, ¿cuenta como gestión de cobranza? La respuesta anterior
   (pregunta 24 del documento del 2026-12-27) trata como cobranza solo lo posterior al vencimiento. Si
   contara, queda a un día del correo de "tu plan venció" y habría que quitarlo o mover ese correo al
   día +3.
3. En "Actualiza tus datos", la casilla de avisos por correo es obligatoria y quien no la quiera
   actualiza sus datos en recepción. ¿Basta esa alternativa para que el permiso sea libre? El artículo 12
   de la Ley 21.719 presume que no lo es si se pide al prestar un servicio que no lo necesita.

### Textos propuestos

**Etapa A, aviso de privacidad** (cambia `VERSION_AVISO_PRIVACIDAD`; nadie vuelve a aceptar los
términos):

- "Avisos por WhatsApp y correo": *Solo los recibes si diste tu permiso. Por correo te llegan los avisos
  de tu plan y el comprobante de tus pagos; por WhatsApp, a lo más dos recordatorios automáticos por
  cada vencimiento. Puedes dejar de recibirlos cuando quieras: en los correos, con el enlace "No quiero
  recibir estos avisos"; en los avisos automáticos por WhatsApp, respondiendo BAJA; o pidiéndolo en
  recepción. Si otro socio del gimnasio usa el mismo número de WhatsApp, dejarán de llegarle a los dos.
  Lo que respondas se revisa solo para saber si pediste la baja, y no se guarda.*
- "Con quién se comparten", sobre Meta: *…recibe tu número y el texto del aviso: tu nombre, el nombre del
  gimnasio y que tu plan vence o está pendiente de renovar. Si el aviso trae un botón para pagar,
  incluye también el código de tu enlace de pago.*
- "Qué datos guarda": agregar *si pediste dejar de recibirlos, y cuándo*.

Los términos §7 dicen que, si no se puede por WhatsApp, "usa el correo si el socio lo aceptó". Propuesta:
*No garantiza que cada aviso llegue; los avisos del plan y los comprobantes se envían por correo, y
WhatsApp es solo un refuerzo.* Ningún gimnasio usa todavía WhatsApp automático, así que se publica junto
con el próximo cambio de los términos y **antes de encender WhatsApp**, para no pedir dos aceptaciones.

**Etapa B, aviso de privacidad:**

- "Para qué los usa": *Avisarte por correo cuando tu plan está por vencer o venció y enviarte el
  comprobante de tus pagos, como parte del servicio que contrataste, salvo que pidas no recibirlos; por
  WhatsApp, solo si lo aceptaste.*
- "Avisos por WhatsApp y correo" parte diciendo: *Si el gimnasio tiene tu correo, los avisos de tu plan y
  el comprobante de tus pagos te llegan ahí, salvo que pidas no recibirlos. Los demás correos y los
  avisos por WhatsApp, solo si diste tu permiso.*

**Etapa B, términos §3** (cambia `VERSION_TERMINOS`: los administradores vuelven a aceptar):

- *Los avisos por WhatsApp solo se envían a socios que dieron su consentimiento; el gimnasio responde de
  que ese consentimiento sea real. Los avisos del plan y los comprobantes de pago se envían por correo a
  los socios del gimnasio como parte del servicio que contrataron con él, salvo a quienes pidan no
  recibirlos. El gimnasio responde de que los correos que registra sean de sus socios, de informarles de
  estos avisos y de anotar a quienes no los quieran.*

## 7. Técnica

**Etapa A**

- Migraciones: `socios.correo_baja_en` y `socios.codigo_avisos` (22 caracteres, único, con
  `generar_codigo_acceso()`, como `codigo_carnet`); restricción para que no haya permiso y baja a la vez;
  tipos de aviso `refuerzo_vence_hoy` y `refuerzo_pendiente`, en su propia migración; y la baja de quien
  retiró su permiso y aún tiene correo, desde la auditoría `socio.editar`. Como la BAJA de WhatsApp, la
  fecha sobrevive a eliminar y restaurar; el enlace de un socio eliminado no encuentra a nadie, así que
  la función de eliminar no cambia, y la de restaurar completa el código que falte.
- `GET /v1/avisos-correo/:codigo` (solo el nombre del gimnasio) y `POST /v1/avisos-correo/:codigo/baja`,
  públicas, con límite por conexión y función `SECURITY DEFINER` para encontrar al socio. La de un clic
  la llaman Gmail y otros desde sus servidores: sin sesión ni `Origin`, y con cuerpo de formulario solo
  en esa ruta. El código no se anota en registros ni en la auditoría. La baja se acepta aunque el
  gimnasio esté inactivo. Acción nueva de auditoría, `SOCIO_BAJA_CORREO`. Abrir esa dirección en el
  navegador (`GET`) lleva a la página de baja, porque algunos programas de correo la abren en vez de
  llamarla. Las cabeceras de un clic exigen HTTPS: en desarrollo no van.
- `avisoQueCorresponde` recibe todos los avisos de deuda del ciclo, también el refuerzo; función nueva
  `refuerzoQueCorresponde`, las dos en `packages/shared`. La separación se revisa otra vez al enviar: un
  correo que no la cumple espera al día siguiente sin gastar el intento.
- El refuerzo solo se crea si el gimnasio tiene WhatsApp encendido, su mensaje aprobado y el socio dio
  su permiso. Con WhatsApp apagado no se crea ninguna fila, y uno que no salió no se muestra como
  "Último aviso".
- `recordatorios/enviar.ts` pierde la elección de canal y el respaldo (`elegirDestinos`,
  `pasarARespaldo`), y `reencolarNoEntregados` ya no pasa a correo lo que Meta no entregó.
  `reponerAvisoOmitido` queda solo para el correo.
- `plantillas-whatsapp.ts`: los 4 mensajes nuevos. Ningún gimnasio tiene conectado WhatsApp, así que no
  hay mensajes que migrar; los 7 anteriores solo están en la cuenta de prueba.
- Pantallas: ficha, último aviso, Configuración → WhatsApp y la página de baja.

**Etapa B**

- `gimnasios.correo_a_todos`, con su función para el superadmin, y la regla `recibeAvisosPorCorreo` en
  un solo lugar para la tarea, el comprobante, la ficha y el conteo del superadmin.

## 8. Pruebas

- Regla: la tabla del §1 con 0 a 30 días de gracia y con días sin tarea; nunca dos avisos el mismo día;
  nunca más de 2 en 7 días ni a menos de 3 días.
- Pago entre dos avisos: lo que falta no sale, tampoco un WhatsApp en espera.
- Baja: abrir la página no cambia nada; el botón y el clic de Gmail sí; repetirla no audita dos veces; un
  código inexistente responde igual; un gimnasio no toca al socio de otro (RLS).
- Quien retiró su permiso antes queda con la baja; quien nunca lo dio, no.
- Etapa B: apagado, nada cambia; encendido, sale a quien no dio permiso y no a quien pidió la baja; la
  bienvenida y el carnet siguen exigiendo permiso; no se enciende sin los términos vigentes.
- E2E de la página de baja en celular y de los tres estados de la ficha.

## 9. Fuera de alcance

- No avisar deuda en domingos ni feriados, y registrar los WhatsApp enviados a mano: ya anotados como
  pendientes.
- Correos que rebotan o que se marcan como spam.

## 10. Lo construido (2026-12-29, etapa A)

Precisiones que aparecieron al construir. No cambian lo aprobado:

- **Qué cuenta como aviso anterior:** uno que se está enviando, o que no se sabe si salió, cuenta desde el
  día de su último intento y no desde el previsto. Es lo más prudente para el límite de la cobranza: en un
  corte raro, el correo siguiente sale un día después.
- **La separación entre avisos de deuda se mide sobre el socio, no sobre el vencimiento:** cuentan los que
  recibió por un vencimiento anterior o por otra membresía. Así, quien paga solo una parte y sigue debiendo
  no recibe otro aviso al día siguiente. Los contadores (uno de cada tipo, tres de "renovación pendiente")
  siguen partiendo de cero con cada vencimiento.
- **El refuerzo pendiente exige exactamente un aviso de "renovación pendiente" en el vencimiento**, haya
  salido o no. Si ya hay un segundo, su turno pasó.
- **Primero el correo:** en cada pasada se anota a lo más un aviso por plan. Quien solo aceptó WhatsApp y se
  inscribe el mismo día en que vence recibe el refuerzo en la pasada siguiente, una hora después.
- El refuerzo se anota solo si el mensaje sin botón está aprobado y es de Utilidad. El del botón se usa
  si además está el suyo.
- **Aceptar WhatsApp después no repone nada;** aceptar el correo repone el aviso de correo omitido, que
  igual espera a cumplir los días de separación.
- Un refuerzo que Meta no entrega queda como "No se pudo entregar por WhatsApp" y no se repite.
- Un permiso de correo dado en "Actualiza tus datos" **antes** de la baja no la deshace al aprobarlo; uno
  posterior sí.
- En la ficha, desmarcar el correo avisa que quedará anotado que el socio pidió no recibir correos. Si
  recepción tenía la ficha abierta cuando el socio se dio de baja, al guardar se pide confirmar.
- La página de baja no se indexa ni se guarda en caché, y no envía su dirección a otros sitios. El código sí
  aparece en los registros de acceso del hosting del panel, igual que en Mi carnet.
- La baja inicial se anota solo donde la auditoría conserva el retiro del permiso. Si esa auditoría ya se
  había borrado, no se puede saber.
  Tampoco se anota si el último retiro fue por borrar el correo de la ficha: eso no es un pedido del socio.

**Al publicar:** el cuerpo de los correos cambia y la clave de idempotencia no. Si un correo quedó en duda
justo antes de publicar y se reintenta dentro de las 24 horas siguientes, Resend lo rechaza y queda como
fallido.

**Sin probar:** el botón de baja de Gmail con un envío real (Gmail exige que las cabeceras vayan firmadas).
