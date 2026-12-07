# Importación sin plan ni teléfono, y cambio de plan desde la ficha

Fecha: 2026-12-06. Estado: aprobado el 2026-12-06.

## Para qué

- Gimnasio Cosmos no puede cargar sus socios: 326 de 327 filas dan error porque faltan plan, fecha de
  vencimiento o teléfono. El gimnasio quiere cargarlos ya y completar los datos después, en el panel.
- En la ficha no se puede corregir la fecha de inicio del plan ni cambiar el plan de un socio.

Son dos entregas, en este orden. La primera destraba a Cosmos.

## Entrega 1: importación flexible

- **Plan y fecha de vencimiento** pueden ir vacíos en cualquier fila (hoy solo en los inactivos). El
  socio queda **sin plan** y se le asigna después desde la ficha. Si viene uno sin el otro, sigue siendo
  error: no se arma media membresía ni se descarta un dato en silencio.
- **Teléfono** puede ir vacío. El socio se ve como "Sin teléfono" y no recibe WhatsApp. Una fila con
  "Acepta WhatsApp = sí" y sin teléfono es error.
- **Apellido** puede ir vacío (decisión del dueño). El **nombre** sigue obligatorio.
- La vista previa dice cuántos socios quedarán sin plan, sin teléfono y sin apellido antes de confirmar.
- El texto de la pantalla de importación se actualiza (la plantilla son solo encabezados y no cambia).
- Para ir completándolos está el filtro **"Sin plan"** de Socios, que ya existe.
- **"Nuevo socio" sigue pidiendo RUT, apellido y teléfono.** Al editar un socio al que le falta el
  apellido o el teléfono se puede guardar sin él; uno que ya existe no se puede borrar.

**Repetidos sin RUT.** Hoy se reconocen por nombre, apellido y teléfono. Con datos vacíos:

- Falta el teléfono (en la fila o en el socio guardado): deben coincidir nombre y apellido.
- Falta el apellido (en la fila o en el socio guardado): deben coincidir nombre y teléfono.
- Faltan los dos en la fila: coincide solo con un socio del mismo nombre que tampoco tenga apellido.

Costos: un tocayo real sin teléfono se informa como repetido y hay que crearlo con "Nuevo socio"; y una
fila con solo el nombre, si después se completa el apellido en el panel, se duplicaría al volver a subir
el archivo (en Cosmos no hay ninguna así).

**Al asignar un plan.** "Asignar plan" calcula el vencimiento como inicio más un periodo. Si se escribe
la fecha en que el socio entró al gimnasio (hace meses), queda con meses de deuda. Por eso el campo pasa
a llamarse **"Inicio del periodo pagado"** y, antes de guardar, se muestra "Vence el …", con aviso si
quedará vencido y cuánto deberá. Va en esta entrega porque Cosmos asignará planes apenas importe.

**Base de datos.** `socios.telefono` acepta vacío (`NULL`) y la regla de WhatsApp pasa a exigir además
que haya teléfono. `socios.apellido` acepta texto vacío (se quita esa parte de la regla; el nombre sigue
exigido). Los gimnasios actuales no cambian.

## Entrega 2: "Cambiar plan" en la ficha

Un botón junto a la membresía vigente, con el plan, la fecha de inicio y el vencimiento que resultará.
"Pagado" significa que la membresía tiene al menos un pago sin anular.

| Situación | Plan | Fecha de inicio | Vencimiento |
|---|---|---|---|
| Sin pagos | se cambia | se corrige | inicio + un periodo; se mueve solo si cambia el inicio o la duración |
| Con pagos, al día | se cambia; rige desde el próximo pago | se corrige (solo informativa) | no se mueve |
| Con pagos, vencido | **primero paga lo atrasado** | se corrige | no se mueve |
| Congelado | primero reactivar | primero reactivar | no se mueve |

- Solo **administrador y staff**. El entrenador puede seguir asignando el primer plan, pero no cambiarlo,
  porque corregir una membresía sin pagos puede borrar deuda.
- **El precio especial se conserva** (decisión del dueño del 2026-12-07, reemplaza a "se quita"). Si el
  plan nuevo dura lo mismo, queda igual. Si dura distinto, el diálogo pide confirmar el monto o escribir
  otro, porque el mismo número pasaría a cubrir otro periodo (descartado: conservarlo sin preguntar; de
  mensual a anual se cobraría un año al precio de un mes). El motivo no cambia.
- La fecha de inicio no puede quedar después del vencimiento.
- Queda en la auditoría quién cambió qué, antes y después.
- Los pagos no se tocan: historial y anulación siguen igual.

**Ojo:** un socio importado con plan no tiene pagos en Corexa, así que se puede corregir libremente
aunque venga vencido del Excel.

## Enfoques

- **Cambio con deuda.** A (elegido por el dueño): primero se paga lo atrasado. B: cambiar y recalcular la
  deuda con el precio nuevo; infla o rebaja lo que el socio ya debía. C: cambiar y perdonar lo atrasado;
  se pierde plata sin querer.
- **Cómo guardar el cambio.** Elegido: editar la membresía vigente; conserva sus pagos y su deuda.
  Descartado: terminarla y crear otra; perdonaría la deuda y separaría los pagos.
- **Teléfono vacío.** Elegido: `NULL`. Descartado: un número de relleno; se vería como real y podría
  recibir mensajes.

## No objetivos

- No se relaja "Nuevo socio": lo opcional vale para la importación.
- No se completan datos con una segunda importación.
- No se guarda un historial de planes en la ficha (queda en la auditoría).
- No se prorratea ni se devuelve plata al cambiar de plan.

## Efectos a tener presentes

- Un socio sin plan no aparece en Morosos ni recibe recordatorios, y con el bloqueo de ingreso activado
  no puede marcar entrada.
- El tope de visitas semanales de semanas pasadas se mostrará según el plan nuevo.
