# Pedir el plan Pro desde "Mi suscripción"

Diseño del 2026-12-14. El dueño de un gimnasio en Básico compara los dos planes, pide el Pro y paga por transferencia solo la diferencia. El superadmin confirma y el Pro se activa.

Depende de `2026-12-13-pago-en-linea-design.md` (funciones por plan comercial) y de `2026-12-02-plataforma-comercial.md` (suscripciones y aviso "Ya transferí").

## Objetivo

Que un gimnasio pase a Pro sin que haya que explicarle las diferencias por fuera, y que lo que paga a mitad de mes sea justo para los dos lados.

**No se hace ahora:** bajar a Básico desde la app, cobro automático de la suscripción, boletas o facturas, correo de aviso al superadmin, ni anunciar funciones que no existen (cobro automático y WhatsApp automático).

## Lo que ve el administrador del gimnasio

En "Mi suscripción", una tarjeta "Planes" con una tabla que compara los dos (actualizada el 2026-12-29, a pedido del usuario; antes eran dos listas):

| Lo que incluye | Básico | Pro |
| --- | --- | --- |
| Precio | El que paga hoy el gimnasio | El del plan Pro |
| Socios, planes y pagos | ✓ | ✓ |
| Morosos y meses atrasados | ✓ | ✓ |
| Avisos por correo a tus socios | ✓ | ✓ |
| WhatsApp con el mensaje listo para enviar | ✓ | ✓ |
| Asistencia con QR: cartel, tablet y recepción | ✓ | ✓ |
| Rechazo del ingreso a quien tiene deuda | ✓ | ✓ |
| Cuentas para tu equipo, con permisos por rol | ✓ | ✓ |
| Ingresos, reportes y Excel | ✓ | ✓ |
| Actualiza tus datos: el socio completa su ficha con un QR \* | ✓ | ✓ |
| Mi carnet: el QR del socio en su celular, con tu logo \* | ✓ | ✓ |
| Lista de rescate: quién dejó de venir \* | ✓ | ✓ |
| Tus socios pagan en línea con Mercado Pago | – | ✓ |
| El pago se registra solo y actualiza el vencimiento | – | ✓ |
| Botón de pago en los correos y en el WhatsApp | – | ✓ |

Debajo van dos notas: "\* La activamos en tu gimnasio cuando la pidas." y "La comisión de Mercado Pago va aparte."

Quien ya está en Pro ve la misma tabla bajo el título "Lo que incluye tu plan Pro", sin precios ni botón: el del Básico no se le muestra. El cobro automático y el WhatsApp automático se agregan a la tabla el día que se enciendan.

El botón **Pedir Pro** abre un diálogo con: cuánto transferir y por qué (los días que le quedan), los datos para transferir, el precio mensual que pagará después, la fecha de la transferencia y la referencia (opcional), y el botón para enviar la solicitud. Si el monto es cero, no se piden datos de transferencia.

Con la solicitud enviada se muestra "Pediste el plan Pro. Estamos confirmando tu pago" y no se puede pedir otra. Si se rechaza, se muestra el motivo y se puede volver a pedir.

## Cuándo aparece la oferta

Todo a la vez:

1. El cobro en línea está disponible en el servidor (`PAGOS_MODO` distinto de `apagado` y clave de cifrado configurada). Así nadie paga un Pro que no puede usar.
2. Hay un plan comercial activo con la función `cobro_en_linea`. Si hay varios, se ofrece el más barato.
3. El plan del gimnasio no tiene esa función.
4. La suscripción no está suspendida ni cancelada.

La piden solo los administradores (`suscripcion.ver`), no el acceso de soporte.

## Cuánto se paga

El monto lo calcula la API, se guarda con la solicitud y no cambia después.

| Situación | Paga para activar | Después |
| --- | --- | --- |
| Mensualidad al día o por vencer | La diferencia por lo que le queda pagado | Precio Pro |
| En periodo de prueba | Nada | Precio Pro al terminar la prueba |
| Vencida o sin pagos | Una mensualidad a precio Pro | Precio Pro |

Diferencia: `precio Pro − precio que paga hoy` (incluye un precio especial). Lo que le queda se cuenta desde hoy hasta `vigente_hasta`: los meses completos pagan la diferencia entera y los días sueltos pagan `diferencia × días / 30`, con tope de un mes, redondeado al peso. Si vence hoy, la diferencia es cero. Si la diferencia es negativa o cero, no paga nada.

Ejemplo con Básico $39.990 y Pro $59.990: 15 días, $10.000; 1 mes, $20.000; 6 meses, $120.000.

## Confirmar o rechazar (superadmin)

La solicitud aparece en la ficha del gimnasio y marcada en la lista de Gimnasios, como los avisos de transferencia.

- **Confirmar:** puede ajustar el monto recibido y el precio mensual del gimnasio (parten con lo pedido y el precio Pro). En una sola transacción se cambia el plan y el precio, se registra el pago y se audita.
  - Diferencia: pago de tipo "cambio de plan", que **no mueve la vigencia**.
  - Vencida o sin pagos: mensualidad normal, que extiende la vigencia.
  - Monto cero: se cambia el plan sin registrar pago.
- **No se puede confirmar** si desde que se pidió cambiaron la vigencia, el plan o el precio del gimnasio: se rechaza y el gimnasio pide de nuevo con el monto correcto.
- **Rechazar:** con motivo.

**Anular** el pago de cambio de plan (solo si es el último, como hoy) devuelve el plan y el precio anteriores.

## Volver a Básico

Lo hace el superadmin con "Editar suscripción" cuando toque la siguiente mensualidad. No hay devolución de la diferencia. No se programa solo: si se cambia antes, el gimnasio pierde el Pro en ese momento.

## Datos

- Tabla nueva `solicitudes_plan`: gimnasio, plan pedido, estado (`pendiente`, `confirmada`, `rechazada`), monto, días, tipo de cobro, fecha y referencia de la transferencia, plan, precio y vigencia que tenía al pedir, quién pidió, quién resolvió, motivo y pago. Una sola pendiente por gimnasio (índice único parcial). RLS por gimnasio; la aplicación no borra.
- `pagos_suscripcion`: columna `tipo` (`mensualidad` por defecto, `cambio_plan`), `plan_anterior_id` y `precio_anterior`. `meses` pasa a permitir 0 solo para `cambio_plan`. Así los ingresos de la plataforma incluyen la diferencia sin tocar sus sumas.

## Casos que las pruebas deben cubrir

- Un gimnasio no ve ni crea solicitudes de otro; staff, entrenador y soporte no pueden pedir.
- Dos envíos a la vez dejan una sola solicitud; dos confirmaciones a la vez, un solo pago.
- Cada fila de la tabla de montos, más precio especial, mes de 31 días y vence hoy.
- Confirmar tras cambiar la vigencia o el plan responde conflicto y no escribe nada.
- Anular el cambio de plan devuelve plan y precio; anular una mensualidad sigue como hoy.
- Con `PAGOS_MODO=apagado` no hay oferta y la API rechaza la solicitud.
