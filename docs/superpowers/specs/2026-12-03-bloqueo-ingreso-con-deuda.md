# Bloqueo del ingreso con deuda (2026-12-03)

Pedido del dueño de Gimnasio Cosmos: que el socio con deuda y quien no está inscrito vean un
mensaje firme ("debes regularizar tu situación para habilitar tu ingreso") y que su ingreso no
quede registrado. Aprobado y publicado a pedido del usuario.

## 1. Qué hace y qué no

- **El software no puede impedir el paso físico.** Lo que hace es **no registrar el ingreso** y
  decirlo con claridad. Si hay una puerta con control, o recepción mirando, es otra capa.
- Aplica al **cartel QR** y al **registro manual** de recepción. La **tablet no cambia**: sigue
  registrando con alerta (el usuario indicó que por ahora la asistencia es por cartel y a mano).
- Es un **interruptor por gimnasio** (`gimnasios.bloquear_ingreso_con_deuda`), **apagado por
  defecto**. Con él apagado todo funciona como antes. Se enciende en Configuración, solo el
  administrador, y queda auditado.

## 2. Quién queda habilitado

`decidirIngreso` (en `packages/shared/src/asistencia.ts`), con el bloqueo encendido:

| Situación del socio | ¿Registra? |
| --- | --- |
| Al día, por vencer | Sí |
| Congelado | Sí (como antes: no debe nada) |
| Vencido o moroso | No (`con_deuda`) |
| Sin plan | No (`sin_vigencia`) |
| Inactivo | No (`sin_vigencia`) |
| RUT que no es socio (cartel) | No |

## 3. Decisión de privacidad: el mismo mensaje para quien debe y quien no está inscrito

El cartel **solo pide el RUT** (decisión del usuario: sin segundo dato como los últimos dígitos del
celular). Cualquiera puede escribir el RUT de otra persona. Si el mensaje para el moroso fuera
distinto al del que no es socio, bastaría un RUT para averiguar si alguien debe (datos personales,
Ley 21.719). Por eso:

- Con el bloqueo encendido, **deuda, sin plan, inactivo y RUT desconocido reciben exactamente el
  mismo mensaje** (`MENSAJES_INGRESO.noHabilitado`), sin nombre, monto ni la palabra "moroso".
  Tienen una prueba de integración que compara el cuerpo de las respuestas byte a byte.
- El éxito dice solo "Ingreso registrado." (`MENSAJES_INGRESO.registrado`).
- **Riesgo que se acepta:** de un "Ingreso registrado" se deduce que ese RUT es de un socio
  habilitado. Es mucho menos que revelar quién debe. Se mitiga con el límite de 40 RUT distintos
  por IP cada 15 minutos y la demora fija de 400 ms (ya existentes).
- Con el bloqueo apagado se conserva el mensaje neutro de antes ("Si estás inscrito…").
- Un RUT que no habilitó el ingreso **no se recuerda** en el celular.

Recepción, en cambio, sabe quién es el socio y está autenticada: ahí el mensaje sí explica el
motivo (`recepcionPorDeuda`, `recepcionSinVigencia`).

## 4. Registro manual y autorización

- Con el bloqueo encendido, `POST /v1/socios/:id/asistencias` responde `409 INGRESO_NO_HABILITADO`
  con el motivo. Un socio inactivo ya no se salva con `confirmarInactivo`.
- **Solo un administrador** (`asistencia.autorizar`) puede autorizar el ingreso, mandando
  `autorizacion: { motivo }` (3 a 300 caracteres). Queda auditado con la acción
  `asistencia.autorizar_ingreso`, el motivo y la alerta. Si el socio no lo necesitaba, queda como
  un registro manual común. Recepción sin ese permiso recibe `403`.
- En la ficha del socio: diálogo "Ingreso no habilitado" con el motivo y, para el administrador, el
  campo del motivo y el botón "Autorizar ingreso".

## 5. Técnica

- Migración `20261205000000_bloquear_ingreso_con_deuda`: columna `bloquear_ingreso_con_deuda`
  (`NOT NULL DEFAULT false`) y función `SECURITY DEFINER` `guardar_bloqueo_ingreso(boolean)`, que
  solo cambia el gimnasio del contexto y devuelve el valor anterior (como `guardar_configuracion`:
  la aplicación no tiene `UPDATE` sobre `gimnasios`).
- `GET/PATCH /v1/configuracion` incluyen `bloquearIngresoConDeuda`; sin el campo en el PATCH, no
  cambia.
- `registrarIngreso` decide **antes** del antirrebote y dentro del bloqueo por socio, así dos marcas
  simultáneas no se saltan la regla. Lanza `IngresoNoHabilitado` y no escribe nada.

## 6. Qué falta o queda fuera

- ~~Aplicar el bloqueo a la **tablet**~~: hecho el 2026-12-28, ver
  `2026-12-28-tablet-bloqueo-con-deuda-design.md`.
- Un RUT escrito por otra persona sigue pudiendo marcar el ingreso de un socio habilitado (ya era
  así con el cartel): no es nuevo.
- Encender el bloqueo en Cosmos **solo después** de cargar los socios y revisar la lista de
  Morosos; antes dejaría afuera a quien sí pagó.

## 7. Pruebas

Integración (`asistencia-bloqueo.test.ts`, 28): cada estado con el bloqueo encendido y apagado,
respuesta idéntica para deuda / no inscrito / otro gimnasio, sin nombres ni monto, demora mínima,
autorización con motivo y su auditoría, staff sin permiso, motivo inválido, interruptor con
auditoría, aislamiento entre gimnasios. Unitarias de `decidirIngreso` y los mensajes. E2E
(`ingreso-con-deuda.spec.ts`): cartel en celular y autorización en recepción. Comprobado con un
sabotaje (bloqueo desactivado en el servicio): 11 pruebas fallan.
