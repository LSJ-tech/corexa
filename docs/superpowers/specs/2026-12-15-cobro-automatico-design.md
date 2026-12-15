# Cobro automático mensual a los socios (Mercado Pago)

Fecha: 2026-12-15 · Estado: **borrador para aprobar**. Lo eligió el usuario el 2026-12-15 entre dos lecturas de "cobro automático": esta es la del gimnasio que le cobra a sus socios. El cobro de la mensualidad de COREXA a los gimnasios queda aparte.

Se construye sobre el cobro en línea ya publicado (`2026-12-13-pago-en-linea-design.md`): la cuenta de Mercado Pago que conecta cada gimnasio, la confirmación consultando a Mercado Pago, `registrarPago` y la lista "por revisar".

## 1. Para qué

Que el socio que quiera deje su tarjeta inscrita una vez y su plan se renueve solo cada mes, sin acordarse y sin pasar por recepción. Menos morosos y menos cobranza para el gimnasio. Es la segunda pieza del plan Pro.

**Se logra cuando:** un socio inscribe su tarjeta una vez y en los meses siguientes su vencimiento avanza solo, sin que nadie haga nada.

**Sería un fracaso si:**
- se le cobra a un socio dos veces el mismo mes sin que nadie se entere;
- se le sigue cobrando después de cancelar, congelar o irse;
- se le cobra un monto distinto sin avisarle;
- un número de tarjeta pasa por Corexa;
- se registra un pago que Mercado Pago no confirmó.

## 2. Alcance

**Incluye**

- Inscribir el cobro automático desde la página de pago del socio (`/pagar/<código>`).
- Registrar solo cada cargo aprobado, como un pago normal de un periodo.
- Ver en la ficha y en Socios quién lo tiene y su próximo cargo.
- Cancelarlo: el socio desde su página, el gimnasio desde la ficha y cualquiera desde Mercado Pago.
- Mantener el cobro alineado con lo que pasa en Corexa: cambio de precio, congelar y reactivar, cambio de plan, baja del socio y gimnasio que pasa a Básico.

**No incluye**

- Cobrar automáticamente la deuda atrasada: primero se paga con el enlace normal.
- Planes por días: solo planes por meses.
- Tarjetas guardadas por Corexa o cargos lanzados desde Corexa (lo hace Mercado Pago).
- Reintentos propios: los hace Mercado Pago.
- El cobro de la mensualidad de COREXA a los gimnasios.
- Comisión de Corexa sobre los cargos.

## 3. Restricciones

- Las reglas de cobro no cambian (CLAUDE.md §9). Cada cargo paga **un periodo** del plan, sumado al vencimiento actual.
- Aislamiento por gimnasio y RLS como en el resto (§6).
- El repositorio es público: ninguna credencial ni dato real en código, pruebas o documentos.
- Solo en planes comerciales con la función nueva `cobro_automatico` (§9).
- Los términos y el aviso de privacidad no se cambian sin la revisión legal (§10).

## 4. Alternativas consideradas

| | Cómo es | A favor | En contra |
| --- | --- | --- | --- |
| **A. Suscripción de Mercado Pago por socio (propuesta)** | Corexa crea en la cuenta del gimnasio una suscripción (`preapproval`) por socio, con su monto. El socio pone la tarjeta en la página de Mercado Pago, y Mercado Pago cobra y reintenta | La tarjeta nunca toca Corexa. Admite precio especial por socio. Mercado Pago maneja reintentos y avisos al pagador | Hay que mantener el monto y el estado alineados con Corexa. Depende de lo que permita la API (§8) |
| B. Plan de suscripción de Mercado Pago por plan del gimnasio (`preapproval_plan`) | Un plan de Mercado Pago por cada plan del gimnasio, y el socio se suscribe a ese plan | Menos objetos que mantener | No admite precio especial. Un cambio de precio toca a todos a la vez. Mercado Pago no sabe qué socio es |
| C. Corexa guarda la tarjeta tokenizada y cobra con la tarea diaria | Clientes y tarjetas de Mercado Pago y un cargo mensual desde Corexa | Control total del día y del monto | Corexa pasa a lanzar cargos y responde por ellos. Los cargos sin CVV exigen permisos de Mercado Pago. Mucho más riesgo |

Se propone **A**. B se descarta por el precio especial y C por el riesgo.

## 5. Cómo lo ve cada uno

**El socio**, en su página de pago:

| Su situación | Qué ve |
| --- | --- |
| Al día o por vencer, plan por meses, gimnasio con la función | Además de "Pagar", la opción **"Pagar automático cada periodo"** con el texto: *"Se cobrará $X cada N mes(es) en tu tarjeta, a partir del dd-mm-aaaa (tu próximo vencimiento), hasta que lo canceles."* Al aceptar va a Mercado Pago a inscribir la tarjeta |
| Vencido o moroso | Solo "Pagar". Bajo el botón: *"Ponte al día para activar el cobro automático."* |
| Ya inscrito | *"Cobro automático activo: próximo cargo $X el dd-mm-aaaa"* y un botón "Cancelar cobro automático" que pide confirmar. Si quedó vencido o moroso porque falló un cargo, también ve "Pagar", para ponerse al día con el enlace normal |
| Plan por días, congelado, inactivo o sin plan | Lo mismo de hoy, sin la opción |

Al volver de Mercado Pago, la página dice "Cobro automático activado" o "No se pudo activar".

**El gimnasio** (administrador y staff; el entrenador solo lo ve):
- En la ficha: la etiqueta "Cobro automático" con el estado (activo, pausado o cancelado), el monto y el próximo cargo, y el botón "Cancelar cobro automático".
- En Socios: un filtro "Con cobro automático".
- Si se registra a mano un pago a un socio con cobro automático activo, la ventana avisa: *"Este socio tiene cobro automático; si pagas aquí, el próximo cargo igual se hará."*
- La lista "Cobros en línea" incluye los cargos automáticos por revisar.

**Invitación desde recepción** (pedida por el usuario el 2026-12-15):

El gimnasio no puede inscribir la tarjeta por el socio: Mercado Pago exige que la ponga y la autorice el propio socio, y la tarjeta nunca pasa por Corexa. Lo que sí hace es mandarle la invitación por correo.

- En "Nuevo socio", una casilla **"Enviar invitación al cobro automático"**, desmarcada por defecto. Solo aparece si el gimnasio tiene la función y el interruptor encendidos, y el plan elegido es por meses. Se puede marcar solo si el socio tiene correo y acepta correo; si no, se ve deshabilitada con el motivo.
- En la ficha, el botón **"Enviar invitación al cobro automático"**, para los socios que ya existen. Aparece cuando la opción está disponible para ese socio (la misma regla de la página: al día o por vencer, vencimiento desde mañana, plan por meses, sin una suscripción vigente) y tiene correo con consentimiento. Lo usan administrador, staff y entrenador (es solo un correo; no cambia datos de cobro). Se puede enviar una vez al día por socio.
- El correo lleva un botón a la página de pago del socio (`/pagar/<código>`), no directo a Mercado Pago, así que no vence: el socio puede abrirlo días después y la página vuelve a revisar si la opción sigue disponible. Texto: *"Hola {nombre}, en {gimnasio} puedes pagar tu plan de forma automática: se cobrará {monto} cada {N} mes(es) en tu tarjeta, desde el {vencimiento}. Para activarlo, entra aquí. Si no lo pediste, ignora este correo."* Sin RUT ni teléfono.
- **La casilla no es el consentimiento.** Solo dice que el socio pidió la invitación. El consentimiento es cuando autoriza en Mercado Pago, después de leer el monto y la fecha en su página.
- Si el socio se inscribe con "El socio paga ahora", el vencimiento queda en el periodo siguiente y la invitación sirve de inmediato. Si el vencimiento es hoy o ya pasó, la casilla no aparece.
- Un correo que no sale no bloquea el alta ni nada más; se puede reenviar desde la ficha. Se audita (`cobro_automatico.invitar`) sin el correo.
- La importación desde Excel no manda invitaciones.

## 6. Cómo funciona

1. **Inscripción.** El socio elige la opción. El servidor revisa que se cumpla todo lo de la §5 (estado, plan por meses, función del plan, cuenta conectada y encendida, nada ya activo). Calcula el monto con la misma función que usa recepción, que considera el precio especial. Crea en la cuenta del gimnasio una suscripción de Mercado Pago:
   - periodo: `duracionMeses` del plan;
   - monto: el de un periodo, en CLP;
   - inicio: el vencimiento actual;
   - referencia: la suscripción de Corexa.

   **El socio escribe su correo** en la página al inscribirse (la página sigue sin mostrar datos guardados). Ese correo va a Mercado Pago como pagador y Corexa lo guarda en la suscripción, solo para avisarle cambios de monto. Inscribirse es su consentimiento para esos avisos. *(Decisión mía; depende de la §8.2.)*

   Guarda la suscripción como `pendiente` y manda al socio a la página de Mercado Pago. Mercado Pago solo devuelve el aviso de cambio de estado; Corexa la pasa a `activa` después de consultarla a Mercado Pago, como con los pagos.
2. **Cada cargo.** Llega el aviso de un pago de la suscripción. No se le cree al contenido: se consulta el pago a Mercado Pago y se exige:
   - estado aprobado;
   - monto en CLP igual al de la suscripción;
   - suscripción que corresponde a esta membresía;
   - cuenta del gimnasio.

   Se guarda como un *cobro* (la misma tabla y los mismos estados del cobro en línea) y se aplica con `registrarPago`, **un periodo**, medio `link`, referencia = id de Mercado Pago. Eso mueve el vencimiento, deja el aviso de "pago recibido" y audita.
3. **Qué periodo paga.** Un cargo paga el periodo que vence en la fecha del cargo, con unos días de holgura (los define quien implemente, según lo que confirme la §8). Pasa a **por revisar**, sin aplicarse, en estos casos:
   - el socio ya pagó ese periodo en recepción;
   - cambió el plan;
   - está congelado;
   - debe más de un periodo;
   - el monto no es el que exige hoy la §9 de CLAUDE.md (por ejemplo, un moroso con precio especial cuyo reintento salió al precio especial: el moroso debe el precio del plan);
   - la suscripción ya estaba cancelada en Corexa, o el gimnasio pasó a Básico o desconectó Mercado Pago (el socio o el gimnasio ya no lo querían).

   El administrador decide si devuelve el cargo en Mercado Pago o lo aplica a mano. Así nunca se aplica un doble cobro en silencio.
4. **Cargo rechazado.** Corexa no hace nada propio. Mercado Pago reintenta. El socio pasa a vencido y a moroso como hoy, con los avisos de siempre. Si Mercado Pago da la suscripción por cancelada tras los reintentos, Corexa la marca `cancelada` y el gimnasio lo ve en la ficha.
5. **Si un aviso no llega,** se consulta el estado de las suscripciones activas y sus cargos en cada corrida de la tarea de recordatorios, como ya se hace con los cobros.
6. **Mantener alineado.** Cada cambio actualiza la suscripción en Mercado Pago:

   | Pasa en Corexa | Le pasa a la suscripción |
   | --- | --- |
   | Cambia el precio del plan o el precio especial | Se cambia el monto según la regla de aviso de la §9.2 |
   | Congelar | Se pausa |
   | Reactivar | Se reanuda, con el próximo cargo en el nuevo vencimiento |
   | Se mueve el vencimiento por otra vía: se anula un pago, cambia el día de pago o cambia la duración del plan | Se mueve el próximo cargo al nuevo vencimiento |
   | Cambio de plan, membresía terminada, socio desactivado o datos eliminados | Se cancela |
   | El gimnasio pasa a Básico | Se cancelan todas sus suscripciones. El superadmin ve cuántas antes de confirmar el cambio |
   | El gimnasio quiere desconectar Mercado Pago | No puede mientras tenga suscripciones activas o pausadas: primero las cancela |
   | El socio pasa a moroso con precio especial | Nada: sus cargos al precio especial pasan a por revisar (paso 3). Al ponerse al día con el enlace pierde el especial, como hoy, y eso es un cambio de precio (§9.2) |

   **Si Mercado Pago no deja mover la fecha del próximo cargo** (se confirma en la §8.4), se cancela la suscripción y el socio recibe un correo para inscribirse de nuevo. Los cargos que caen fuera de fecha mientras tanto pasan a por revisar. *(Decisión mía.)*

   Si la llamada a Mercado Pago falla, no se deshace el cambio en Corexa. La suscripción queda marcada "desalineada", se reintenta en la tarea y el gimnasio lo ve en la ficha. Un cargo que llega con el monto viejo pasa a por revisar (paso 3).
7. **Cancelación desde Mercado Pago:** llega el aviso de cambio de estado y Corexa la marca `cancelada`.
8. **Avisos:** a un socio con cobro automático activo no se le manda el aviso preventivo ("tu plan vence…"). El vencido y el moroso salen igual, porque significan que el cargo falló.

### Datos

- `suscripciones_cobro` (nueva, con `gimnasio_id` y RLS): membresía, id de la suscripción de Mercado Pago, correo del pagador, monto (y monto nuevo pendiente con la fecha desde la que rige), periodo en meses, próximo cargo, estado (`pendiente`, `activa`, `pausada`, `cancelada`), si está desalineada, motivo de cancelación, creada y cancelada en. Una sola no cancelada por membresía (índice único parcial).
- `cobros_en_linea` suma una referencia opcional a la suscripción, para los cargos automáticos.
- Lo que se audita: la inscripción, la cancelación (por quién, o "Mercado Pago"), los cambios de monto y las pausas.
- Eliminar los datos de un socio cancela su suscripción antes de anonimizar.

### Configuración

Sin variables nuevas: usa `PAGOS_MODO`, la aplicación de Mercado Pago y los tokens de cada gimnasio que ya existen. El proveedor simulado (`fake`) suma suscripciones y cargos simulados para las pruebas.

## 7. Etapas

0. **Confirmar la §8 con cuentas de prueba de Mercado Pago, antes de escribir código.** Si el punto 1 o el 2 salen mal, el diseño vuelve a revisión.
1. Inscripción: función del plan, opción en la página del socio y suscripción `pendiente` → `activa`.
2. Cargos: confirmación, aplicación, por revisar y consulta en la tarea.
3. Alineación: precio, congelar y reactivar, cambio de plan, bajas, paso a Básico y desconexión.
4. Panel: ficha, filtro, aviso en el registro manual y quitar el aviso preventivo.
5. Invitación desde recepción: casilla en "Nuevo socio", botón en la ficha y su correo (§5).

Antes de abrirlo a socios: una prueba real pequeña. Se inscribe una tarjeta propia con un plan de prueba de $500 y se dejan pasar dos cargos. Uno se devuelve y la suscripción se cancela al final.

**Pruebas que no pueden faltar:**
- cargo repetido y dos avisos a la vez;
- pago en recepción y cargo el mismo periodo;
- cargo con monto viejo;
- cargo después de cancelar;
- congelar y reactivar;
- moroso que pierde el precio especial;
- cuenta de otro gimnasio;
- paso a Básico con suscripciones activas;
- aislamiento entre gimnasios.

## 8. Por confirmar en Mercado Pago (bloquea la etapa 1)

| # | Punto | Por qué importa |
| --- | --- | --- |
| 1 | Si se puede crear una suscripción (`POST /preapproval`) **sin plan** y **sin tarjeta**, en estado pendiente, con el token OAuth del gimnasio, y si devuelve un `init_point` donde el socio pone su tarjeta | Es la base del diseño A |
| 2 | Si `payer_email` es obligatorio y si **tiene que ser el correo de una cuenta de Mercado Pago** del socio | Si obliga a tener cuenta de Mercado Pago, muchos socios no podrían usarlo. Si es obligatorio, el socio sin correo no puede inscribirse y el correo viaja a Mercado Pago (aviso de privacidad) |
| 3 | Monedas y medios en Chile: CLP, tarjetas de crédito y de débito | El débito es lo más común entre socios |
| 4 | El día del cargo: si `start_date` fija el día de cada mes, qué pasa en los meses cortos y **si se puede mover la fecha del próximo cargo de una suscripción ya creada** | El cargo tiene que caer en el vencimiento, que ya usa "el último día si el mes no lo tiene". Si la fecha no se mueve, cada cambio de vencimiento obliga a reinscribir (§6.6) |
| 5 | Cambiar el monto (`PUT /preapproval/{id}`) y si Mercado Pago avisa al pagador o le pide aceptar | Define si basta el correo de Corexa (§9.2) |
| 6 | Pausar y reanudar (`status: paused` / `authorized`) y cancelar (`cancelled`) | Congelar, reactivar y bajas |
| 7 | Cómo se ven los cargos: si cada uno es un pago normal consultable en `/v1/payments/{id}`, cómo se liga a la suscripción (`preapproval_id`, `external_reference`) y los temas del aviso (`subscription_preapproval`, `subscription_authorized_payment`, `payment`) | Confirmación de cada cargo y alineación |
| 8 | Reintentos tras un rechazo: cuántos, cada cuánto y cuándo da la suscripción por cancelada | Qué ve el gimnasio y cuándo |
| 9 | La comisión de un cargo de suscripción frente a la de Checkout Pro | Lo absorbe el gimnasio (§9.1) |

### Resultados de la prueba del 2026-12-15

Se hizo con credenciales de prueba (vendedor de prueba y comprador de prueba) y el script `apps/api/scripts/mp/probar-suscripcion.ts`. La suscripción de prueba vence el 17-12, que es cuando se ve el primer cargo.

| # | Estado | Lo que se vio |
| --- | --- | --- |
| 1 | **CONFIRMADO** | `POST /preapproval` sin plan y sin tarjeta, `status: pending`, responde 201 con `init_point` (`/subscriptions/checkout?preapproval_id=…`). Con un `start_date` futuro, Mercado Pago lo toma como días gratis (`free_trial`) y deja `next_payment_date` en esa fecha: el primer cargo puede caer en el vencimiento. **Monto mínimo: $950 CLP.** El pagador no puede ser el mismo usuario que el vendedor |
| 2 | **CONFIRMADO** | `payer_email` es obligatorio al crear. **No exige cuenta de Mercado Pago**: en una pestaña de incógnito se llega directo a la tarjeta, y el formulario vuelve a pedir un e-mail ("te servirá como comprobante"). La API no devuelve el correo del pagador (sale vacío): Corexa guarda el suyo |
| 3 | Parcial | CLP sí. Aceptó una Mastercard de crédito. Débito sin probar |
| 4 | **DESCARTADO mover la fecha** | `PUT` con `auto_recurring.start_date` y con `next_payment_date` responde 200 **pero no cambia nada** (`last_modified` igual). `has_billing_day: false`: cobra cada mes contando desde `start_date`. Se usa la rama "reinscribir" de la §6.6. Mercado Pago responde 200 aunque ignore el cambio: **después de cada `PUT` hay que volver a consultar y comparar** |
| 5 | **CONFIRMADO** (monto) | `PUT auto_recurring.transaction_amount` aplica de inmediato y no le pide nada al comprador. Falta ver si le llega un correo de Mercado Pago |
| 6 | **CONFIRMADO** pausar y reanudar | `paused` → `authorized` funciona. Al reanudar, `next_payment_date` no se mueve. Cancelar se prueba al final |
| 7, 8, 9 | Pendiente | Se ven con el primer cargo (17-12) |

## 9. Decisiones propuestas (confirmar al aprobar)

1. Mismo precio que en recepción: **el gimnasio absorbe la comisión**, igual que en el enlace.
2. **Cambio de monto:** una baja se aplica de inmediato. Una subida se le avisa al socio por correo (al que dio al inscribirse) con el monto nuevo y la fecha desde la que rige. **Rige solo en los cargos que caen al menos 7 días después del aviso** (decidido por el usuario el 2026-12-15): si el próximo cargo cae antes, ese cargo se hace con el monto anterior y se aplica normal (es legítimo), y la subida rige desde el siguiente. Ese mes el gimnasio recibe el monto anterior. La fecha del cargo no cambia: siempre es el vencimiento.
3. **Función aparte:** `cobro_automatico` es separada de `cobro_en_linea`, para encenderla primero solo en el gimnasio de prueba. El Pro incluye las dos cuando esté probada.
4. El administrador del gimnasio decide si lo ofrece, con un interruptor propio apagado por defecto, como el cobro en línea.
5. El socio puede cancelar desde su página sin pedir permiso a nadie.

## 10. Lo que tienen que hacer las personas

- **Usuario (DevQuad):** confirmar la §8 con cuentas de prueba (yo preparo las pruebas y los pasos) y hacer la prueba real pequeña.
- **Revisión legal (la esposa del usuario):** texto en términos y aviso de privacidad sobre el cobro recurrente, el correo que viaja a Mercado Pago y cómo cancelar. Sube `VERSION_TERMINOS`.
- **Dueño del gimnasio:** decidir si lo ofrece y contárselo a sus socios.

## 11. Queda a criterio de quien implemente

- Nombres de rutas, módulos y estados internos.
- La holgura de días del paso 3 de la §6, una vez confirmada la §8.
- La forma de las pantallas, siguiendo el panel actual.
- Los límites de solicitudes de las rutas públicas nuevas.
