# Cobro automático de la suscripción de COREXA

> **Postergado el 2026-12-24.** El usuario prefirió un [botón para pagar](2026-12-24-boton-pagar-corexa-design.md). Nada de este documento está construido.

Diseño del 2026-12-24, **aprobado por el usuario el mismo día**. Cada gimnasio puede inscribir una tarjeta y pagar solo su mensualidad de COREXA. El dinero llega a la cuenta de Mercado Pago de DevQuad y el pago queda registrado sin que nadie lo confirme.

No confundir con el [cobro automático a socios](2026-12-15-cobro-automatico-design.md), donde el gimnasio le cobra a sus socios y el dinero va a la cuenta del gimnasio. Aquí se llama **pago automático de COREXA**.

## 1. Para qué

Hoy cada gimnasio transfiere, avisa con "Ya transferí" y el superadmin revisa su banco y confirma. Se busca dejar de perseguir y confirmar mensualidades.

**Objetivos**

- El gimnasio inscribe su tarjeta una vez, y cada cargo aprobado extiende su vigencia un mes.
- El superadmin solo interviene cuando algo no cuadra.
- El gimnasio cancela cuando quiera, sin pedirlo.

**No se hace ahora:** boletas, facturas ni IVA; pagos de varios meses; cobrar con tarjeta la diferencia al pasar a Pro; suspender solo por falta de pago; botón de pago único.

**Sería un fracaso si** cobra dos veces un mes, cobra a un gimnasio que ya se dio de baja, sube el precio sin aviso o deja un cargo sin registrar ni mostrar.

## 2. Caminos considerados

| Camino | A favor | En contra |
| --- | --- | --- |
| **A. Automático dentro de COREXA (elegido por el usuario, 2026-12-24)** | El pago se registra solo; reutiliza la conexión con Mercado Pago | Es el que más trabajo toma |
| B. Suscripción creada a mano en Mercado Pago | Casi sin programación | Cada pago, cambio de precio y baja se hace a mano |
| C. Botón "Pagar" cada mes | Se registra solo, sin inscribir tarjeta | No es automático: se puede olvidar |

## 3. Decisiones del usuario

- El dinero llega a la **cuenta de Mercado Pago de la plataforma** (2026-12-24). Reemplaza la decisión del 2026-12-13 de cobrar solo por transferencia.
- Es opcional, para Básico y Pro. La transferencia sigue existiendo.
- Suspender por falta de pago sigue siendo decisión del superadmin.

## 4. Lo que ve el gimnasio

Solo el administrador, en **Mi suscripción**. El acceso de soporte no puede inscribir ni cancelar.

```
Pago automático
Paga tu mensualidad con tarjeta, sin transferir cada mes.
Se cobrarán $39.990 cada mes, desde el 25-01-2027, hasta que lo canceles.
Correo para Mercado Pago: [______________]
[ Activar pago automático ]
```

| Situación | Qué ve |
| --- | --- |
| Al día o por vencer | La tarjeta de arriba. Al aceptar va a Mercado Pago a inscribir la tarjeta, que nunca pasa por COREXA |
| En prueba, sin pagos o vencido | "Haz tu primer pago (o ponte al día) por transferencia para activar el pago automático." |
| Activo | "Próximo cargo: $39.990 el 25-01-2027" y **Cancelar pago automático**, que pide confirmar |
| Falló un cargo | "No pudimos cobrar tu mensualidad." Mercado Pago puede reintentar. También puede transferir: eso cancela el pago automático, para que un reintento no le cobre dos veces, y después puede activarlo de nuevo |
| Suspendido o cancelado | Nada |

**Cambio respecto de lo conversado:** se había hablado de permitir la inscripción en periodo de prueba. El primer pago después de la prueba es proporcional hasta el día de cobro, y una suscripción de Mercado Pago cobra siempre el mismo monto. Por eso el primer pago va por transferencia y desde el segundo puede ser automático.

## 5. Lo que ve el superadmin

- En **Planes comerciales**, la tarjeta **Pago automático de COREXA**: conectar su cuenta de Mercado Pago y un interruptor, **apagado por defecto**. Apagarlo impide inscripciones nuevas; las que existen siguen, y se pueden cancelar todas con un botón aparte.
- No puede desconectar ni cambiar la cuenta mientras haya pagos automáticos activos, inscripciones sin terminar o cancelaciones sin confirmar en Mercado Pago.
- En la lista de gimnasios, la etiqueta **Pago automático**. En la página del gimnasio, su estado, el próximo cargo, los cargos recibidos y el botón para cancelarlo.
- Los cargos **Por revisar**, con su motivo y el botón para marcarlos como resueltos.
- Los pagos automáticos aparecen en el historial como **Tarjeta · Mercado Pago**.

## 6. Reglas de dinero

1. **Monto:** el `precio_mensual` de la suscripción del gimnasio, incluido su precio especial. Mínimo $950, el de Mercado Pago. La comisión la absorbe COREXA. No se suma IVA: si más adelante se agrega, es una subida de precio.
2. **Fecha:** el primer cargo cae en `vigente_hasta` y los siguientes el mismo día de cada mes. Para inscribirse, `vigente_hasta` debe ser desde mañana, coincidir con el día de cobro del gimnasio y ese día debe ser del 1 al 28. Si no coincide, el siguiente pago es proporcional y va por transferencia.
3. **Un cargo aprobado paga un mes completo**, sumado a `vigente_hasta`, aunque Mercado Pago lo haya cobrado unos días tarde por un reintento. No se usa la regla del pago atrasado por transferencia, que cuenta desde la fecha del pago: el gimnasio pagó un mes completo.
4. **Un cargo no se aplica y queda Por revisar** si: el monto, la moneda o la cuenta no coinciden; llega más de 3 días antes de `vigente_hasta`; el gimnasio debe más de un mes; ya se había aplicado ese periodo; o el pago automático estaba cancelado.
5. **Nunca se devuelve ni se anula solo.** Si Mercado Pago informa una devolución o un contracargo de un cargo aplicado, queda Por revisar y el superadmin decide si anula el pago.
6. **Si cambia la vigencia, el día de cobro o se anula un pago** y la vigencia ya no coincide con el próximo cargo, el pago automático se cancela y se invita al gimnasio a inscribirse otra vez, porque Mercado Pago no permite mover la fecha. Ocurre, por ejemplo, si transfiere varios meses por adelantado. Antes de registrar un pago a mano, el superadmin ve ese aviso.

## 7. Cambios de precio y de plan

- **Una baja** rige desde el próximo cargo.
- **Una subida** hecha por el superadmin rige solo en cargos que caen al menos 7 días después de que salió el correo de aviso. Si el cargo cae antes, se cobra y se acepta el precio anterior. Si el correo no sale, la subida no rige.
- **Pasar a Pro:** la diferencia se sigue transfiriendo. El diálogo de "Pedir Pro" dice el precio que se cobrará en la tarjeta. Como el gimnasio lo pidió y lo aceptó ahí, al confirmarse rige desde el próximo cargo, sin esperar los 7 días. Si el superadmin confirma un precio mayor que el mostrado, sí corre la regla de los 7 días.

## 8. Fallas y bajas

- **Cargo fallido:** si a la mañana siguiente de `vigente_hasta` no hay un cargo aprobado, sale un correo al administrador y otro al superadmin, una sola vez por mes. Mercado Pago reintenta según sus reglas. El gimnasio pasa a "vencida" como hoy, sin perder el acceso.
- **Mercado Pago da de baja la suscripción** o el gimnasio la cancela allá: COREXA lo refleja y avisa a ambos.
- **El gimnasio cancela:** no se cobra más y conserva lo pagado hasta `vigente_hasta`. Siempre puede cancelar, aunque el interruptor de la plataforma esté apagado.
- **El superadmin suspende o cancela al gimnasio:** el pago automático se cancela en la misma operación. Al reactivarlo, el gimnasio se inscribe de nuevo.
- **Mercado Pago no responde:** la cancelación queda guardada y la tarea la reintenta. Un cargo que alcance a pasar queda Por revisar.
- **Un gimnasio con inscripciones o cargos** no se puede eliminar.

## 9. Cómo se construye

- **Cuenta de la plataforma:** tabla nueva de una sola fila con los tokens cifrados con `MP_CLAVE_CIFRADO`, conectada con el mismo flujo OAuth de los gimnasios. Una cuenta de gimnasio nunca se usa para cobrar COREXA, ni al revés.
- **Dos tablas nuevas por gimnasio:** la inscripción (id en Mercado Pago, correo, monto, monto nuevo y desde cuándo rige, próximo cargo, estado, si falta sincronizar) y sus cargos (id del pago, monto, estado, motivo, pago registrado). Máximo una inscripción vigente por gimnasio; el id del pago es único. No se reutilizan `suscripciones_cobro` ni `cobros_en_linea`, que dependen de la membresía de un socio.
- **Se reutiliza:** el proveedor de Mercado Pago (crear, consultar y actualizar suscripciones, buscar cargos), el proveedor simulado y el orden de trabajo del cobro a socios: primero se guarda en COREXA y después se llama a Mercado Pago, siempre fuera de una transacción.
- **Registro del pago:** `pagos_suscripcion` exige hoy quién lo registró. Pasa a aceptar vacío **solo** cuando el pago viene de un cargo (CHECK), y guarda ese cargo. El cálculo de vigencia de la regla 3 va en `packages/shared`, con pruebas.
- **La tarea horaria es la fuente de verdad**, sin depender de avisos de Mercado Pago. Revisa inscripciones, cargos de los últimos 10 días, cambios sin sincronizar y correos. Un cargo de las 12:00 se registra a la mañana siguiente. Incluye a los gimnasios suspendidos, porque ahí pueden quedar cancelaciones pendientes; hoy la tarea solo recorre los activos.

**Seguridad**

- Los tokens de la plataforma no los lee ningún gimnasio, ni se muestran al superadmin.
- Cada gimnasio lee solo su inscripción y sus cargos (RLS). Un administrador no puede marcar un cargo como aplicado, crear un pago ni cambiar su vigencia: eso solo lo hacen la tarea del sistema y el superadmin. Hoy esas tablas las escribe solo el superadmin; el plan debe definir cómo escribe la tarea sin abrir ese permiso a los gimnasios.
- Inscribir, cancelar, aplicar un cargo y conectar la cuenta quedan en la auditoría, sin correos ni tokens.

## 10. Antes de encenderlo

1. **Prueba real del cobro a socios:** se programa después de ver el primer cargo real (previsto para el 26-12-2026), porque se leen con el mismo código. No se enciende para gimnasios hasta ver el segundo cargo (26-01-2027).
2. **Comprobar** que la cuenta de la plataforma se puede conectar con OAuth y cobrar suscripciones. Si no, se usa el token propio de la aplicación. Quien paga no puede ser la misma cuenta que cobra.
3. **Prueba real propia** con un gimnasio de prueba: inscribir, un cargo, devolverlo y cancelar.
4. **Requisitos tributarios:** revisar los de estos pagos y sus documentos.
5. **Términos de uso:** agregar el pago automático, el aviso de 7 días y la cancelación, con revisión legal.

**Cambiar después a otra cuenta** obliga a cancelar todas las inscripciones y a que cada gimnasio inscriba su tarjeta de nuevo.

## 11. Pruebas

- Unitarias: extensión de un mes con cargo a tiempo y atrasado, fin de año, subida con 7 días y paso a Pro.
- Integración: cada motivo de Por revisar, cargo repetido y simultáneo, cancelar con Mercado Pago caído, suspender con pago automático activo, transferencia adelantada y aislamiento entre gimnasios.
- E2E con el proveedor simulado: inscribir, recibir un cargo, ver el pago y cancelar.

## 12. Decisiones propuestas

Propuestas durante el diseño y aprobadas por el usuario el 2026-12-24: el primer pago por transferencia (§4), aplicar siempre un mes completo (§6.3), cancelar cuando la fecha deja de calzar (§6.6), no esperar 7 días al pasar a Pro (§7) y un correo por mes ante un cargo fallido (§8).
