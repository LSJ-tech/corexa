# La tablet aplica el bloqueo del ingreso con deuda (2026-12-28)

El dueño de Gimnasio Cosmos quiere usar la tablet de entrada y que rechace a quien tiene deuda. El
bloqueo existe desde el 2026-12-03 para el cartel y el registro manual
(`2026-12-03-bloqueo-ingreso-con-deuda.md`); la tablet quedó para "cuando se use". Diseño aprobado
por el usuario el 2026-12-28.

## 1. Qué cambia

- La casilla de Configuración "No registrar el ingreso de quien tiene deuda o no está inscrito" vale
  también para la tablet. Una sola casilla para cartel, recepción y tablet; sigue apagada por defecto.
- Con ella encendida, la tablet decide igual que el cartel (`decidirIngreso`, sin cambios):

| Situación del socio | ¿Registra? | Pantalla |
| --- | --- | --- |
| Al día, por vencer | Sí | verde, como hoy |
| Congelado | Sí | ámbar, como hoy |
| Vencido (también dentro de los días de gracia) o moroso | No | roja |
| Sin plan o inactivo | No | roja |
| Código que no es de un socio del gimnasio | No | gris, como hoy |

- La pantalla roja dice "Ingreso no habilitado. Acércate a recepción.", sin nombre, monto ni motivo:
  la ve cualquiera que esté en la entrada.
- Con la casilla apagada nada cambia.

## 2. Autorizar un ingreso

Sin cambios de permisos (decisión del usuario): el administrador y el staff autorizan desde la ficha
del socio, con un motivo que queda en la auditoría; el entrenador lo pide y uno de ellos lo aprueba
antes de 10 minutos. Al autorizar, el ingreso queda registrado en ese momento: el socio no vuelve a
pasar su QR.

## 3. Alternativas descartadas

- **Una casilla aparte para la tablet:** dos reglas distintas en la misma entrada confunden a
  recepción, y nadie la pidió.
- **Decir el motivo en la pantalla** ("tienes un pago pendiente"): expone la deuda frente a otros.
- **Seguir registrando y solo avisar en rojo:** el dueño pidió que se rechace, y el historial diría
  que entró.

## 4. Técnica

- `POST /v1/asistencia/tablet/ingresos` lee el bloqueo del gimnasio (`bloqueaIngreso`) y lo pasa a
  `registrarIngreso`. `IngresoNoHabilitado` se atiende **dentro** de la transacción: así se conserva
  el "último uso" de la tablet.
- `esquemaRespuestaTablet` suma el resultado `no_habilitado` y el tono `rojo`.
- Sin migración, sin variables de entorno y sin permisos nuevos.
- **Una tablet con la página vieja abierta** no entiende el resultado nuevo: a quien se rechaza le
  muestra "Sin conexión" en vez del aviso rojo (tampoco lo registra). Se resuelve recargando la página
  de la tablet después de publicar.

## 5. Límites

- COREXA no cierra la puerta: avisa y no registra. Alguien de recepción tiene que estar atento.
- El intento rechazado no se guarda en ninguna parte.
- Antes de encenderla en un gimnasio hay que revisar Morosos: quien figure con deuda por error queda
  afuera.

## 6. Pruebas

Integración: vencido dentro de la gracia, moroso, sin plan e inactivo (misma respuesta, sin datos y sin
registro); al día, por vencer y congelado pasan; código ajeno sigue gris; el "último uso" se guarda;
autorización desde recepción después del rechazo. Con la casilla apagada, las pruebas de siempre. E2E:
la cámara simulada lee el QR de un moroso y la pantalla sale roja sin su nombre. A mano, con una tablet
real: que lea desde un celular y se vea bien.
