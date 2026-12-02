# Plataforma comercial del superadmin

Fecha: 2026-12-02. Pedida y **aprobada por el usuario** ("quiero uso comercial porque sé que esto va
a escalar"; "el cobro será por transferencia"; "ya implementémoslo y vamos viendo"). Este documento
registra lo que se decidió en la conversación.

## Intención

El superadmin deja de ser una lista de gimnasios y pasa a ser el **panel del dueño de la
plataforma**: qué planes vende, cómo paga cada gimnasio, cuáles necesitan atención y cuáles no
están usando el sistema. El dueño de COREXA recomendará nuevos gimnasios, así que esto debe escalar.

## Reglas que se fijaron

- **No se ve el dinero de los gimnasios.** Lo que cobra cada gimnasio a sus socios es de ellos.
  El superadmin solo ve **cantidades** de uso (socios por estado, último pago, última asistencia,
  último ingreso del administrador) y **lo que el gimnasio le paga a COREXA**.
- **Cobro por transferencia, registrado a mano.** El superadmin anota cada transferencia que ve en
  su banco. No hay cobro automático ni integración bancaria (§19 de CLAUDE.md): el diseño queda
  preparado para conectarlo después.
- **Nada bloquea por sí solo.** El estado de la suscripción se calcula; suspender es un botón del
  superadmin. El sistema solo **sugiere** suspender con más de 7 días de atraso.
- **Los topes de socios de un plan solo informan**, porque aún no se define cuánto cobrar.
- **Suspender o cancelar cierra el acceso** del gimnasio y sus sesiones y **nunca borra datos**.
- **Un gimnasio con pagos a la plataforma no se puede eliminar**: esos pagos son el registro de lo
  que ingresó. Se cancela o se suspende.
- **No emite boletas ni facturas.** Depende de cómo se formalice DevQuad ante el SII. El pago admite
  anotar el número del documento.

## Estados de la suscripción (calculados)

| Estado | Condición |
| --- | --- |
| `cancelada` | Tiene fecha de cancelación (manda sobre todo) |
| `suspendida` | Tiene fecha de suspensión |
| `activa` | Pagada hasta más de 7 días adelante |
| `por_vencer` | Pagada hasta dentro de 0 a 7 días (incluye el día del vencimiento) |
| `vencida` | Pagada hasta una fecha ya pasada |
| `en_prueba` | Sin período pagado y con prueba vigente (hasta el final de su último día) |
| `sin_pago` | Sin período pagado ni prueba vigente |

## Pagos

- Un pago cubre de 1 a 24 meses y vence el mismo día del mes (`dia_cobro`), sin correrse por meses
  cortos.
- **A tiempo** (período o prueba vigentes): se suma al vencimiento. **Atrasado** o primer pago: se
  cuenta desde la fecha del pago, sin acumular los meses que no se pagaron.
- Idempotente con `claveEnvio`. Solo se anula el **último** pago válido, con motivo; al anularlo la
  suscripción vuelve a su vencimiento anterior. Registrar y anular quedan auditados.
- Un gimnasio **suspendido puede pagar**, pero sigue suspendido hasta que el superadmin lo reactive.

## Modelo de datos

- `planes_comerciales` (global, sin `gimnasio_id`, excepción de CLAUDE.md §6.1): nombre único,
  precio mensual, tope de socios opcional, activo.
- `suscripciones` (una por gimnasio): plan, precio acordado y motivo, prueba hasta, vigente hasta,
  día de cobro, suspensión, cancelación, referido por, notas.
- `pagos_suscripcion`: monto, meses, fecha, referencia, documento, vencimiento y día de cobro
  anteriores (para anular), anulación, clave de envío. Nunca se borra.
- Función `plataforma_uso_gimnasios()` (SECURITY DEFINER, solo superadmin): devuelve solo cantidades.

## Seguridad

- Escriben únicamente el superadmin y solo sobre el gimnasio fijado en su contexto (RLS). Cada
  gimnasio puede **leer** su suscripción, sus pagos y su plan (para "Mi suscripción").
- La aplicación no puede borrar filas ni cambiar `gimnasio_id`; el superadmin no abre las tablas de
  socios, pagos de socios ni asistencia: solo recibe los conteos de la función.
- Tests de aislamiento contra PostgreSQL real, y se comprobó que fallan si se debilita una política.

## Etapas

1. **Servidor** (hecha): modelo, reglas compartidas, API y tests.
2. **Pantallas del superadmin** (hecha): lista con vida y filtros, página por gimnasio, planes
   comerciales y totales.
3. **"Mi suscripción" para el administrador del gimnasio** (hecha): ve su plan, hasta cuándo está
   pagado, los datos para transferir y su historial de pagos, y avisa con "Ya transferí" (fecha,
   monto, meses y número de operación). Los datos bancarios son un **ajuste editable por el superadmin
   en el panel** (decisión del usuario), no una variable de entorno: así no dependen de un redeploy.

## Aviso "ya transferí"

- El aviso **no cambia nada por sí solo**: el superadmin lo confirma al ver la plata en su banco y
  recién ahí se registra el pago (con las mismas reglas que un pago directo); o lo rechaza con un
  motivo que el gimnasio ve y puede avisar de nuevo.
- Un gimnasio tiene **a lo más un aviso pendiente** (índice único parcial), para que no se llene.
- Al confirmar se pueden corregir los meses, el monto y la fecha. Dos confirmaciones a la vez
  registran un solo pago.
- Lo que el gimnasio ve de su suscripción **no incluye** las notas internas, el motivo de su precio,
  quién lo recomendó ni los motivos de una suspensión. Solo lo ve su administrador (no el staff).
- La auditoría de los datos bancarios deja constancia del cambio pero **no guarda el texto**.
- Un gimnasio **suspendido o cancelado no puede entrar** (su acceso está cerrado), así que no puede
  avisar desde el panel: lo hace por fuera y el superadmin registra el pago y lo reactiva.

## Para después

Cobro automático (Fintoc, Khipu, Mercado Pago), límites que bloqueen, avisos por correo al dueño
del gimnasio antes de vencer, **un correo al superadmin cuando un gimnasio avisa que transfirió**,
un aviso dentro del panel del gimnasio cuando su mensualidad está por vencer, paginación de la lista
cuando haya muchos gimnasios, e ingresos históricos por mes.
