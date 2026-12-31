# El adulto autoriza los datos de un menor: "Actualiza tus datos"

Estado: **aprobado por el usuario el 2026-12-31**. El paso 1 se programa y publica ese día. El paso 2 se adelantó ese mismo día a pedido del usuario, que también aprobó sus textos legales: `docs/superpowers/plans/2026-12-31-autorizar-datos-de-menores.md`.

Pedido: con la fecha de nacimiento obligatoria, la casilla "Tengo 14 años o más, o soy su mamá, papá o representante" sobra. Menor es quien tiene menos de 18 años, y a su mamá, papá o representante le debe llegar un correo para autorizar los datos.

## 1. Para qué

El gimnasio necesita un respaldo de quién autorizó guardar los datos de un menor, no una casilla que cualquiera marca.

**No es:** una prueba de parentesco. El correo prueba que alguien con acceso a él aceptó. Un menor podría escribir el de un amigo, y por eso recepción mira el nombre.

## 2. Opciones consideradas

| | Qué es | A favor | En contra |
| --- | --- | --- | --- |
| **A (elegida)** | Paso 1 ahora; el correo al adulto junto con menores, sobre la misma página `/firmar` | Una sola página, un solo registro de autorizaciones | El correo no sale ese mismo día |
| B | Construir ya un enlace solo para esto | Antes | Habría que rehacerlo o mantener dos páginas para lo mismo |
| C | Preguntar "¿eres menor?" con una casilla | Simple | La fecha ya lo dice |

## 3. Paso 1: la casilla solo para menores

- La casilla aparece cuando la fecha escrita es de alguien con menos de 18 años en el día de Chile. Un mayor no la ve ni se le exige, tampoco en la API.
- Un menor la ve y la necesita, como hasta ahora, también directo a la API.
- Sin fecha, con una fecha imposible o futura, no aparece: primero se corrige la fecha.
- La bitácora anota `declaroEdad` solo si se pidió: era menor el día en que envió, o el envío es anterior a que se pidiera la fecha.
- **Texto (cambiado el mismo día, pedido por el usuario):** "Es menor de 18 años: soy su mamá, papá o tutor y autorizo el envío de estos datos". Hablar de 14 años era incoherente si la regla es ser menor de 18.
- Sin migración ni cambios en los textos legales. Primero la API y enseguida el panel: al revés, la API anterior rechazaría a un mayor por una casilla que no ve.

## 4. Paso 2: el correo al adulto

Lo que ve un menor al escribir su fecha, en vez de su correo y de las casillas:

```
Tienes menos de 18 años: un adulto debe autorizar.
Nombre de tu mamá, papá o representante  [            ]
Su correo                                [            ]
[ Enviar ]
```

- No se le pide su correo ni se le muestran los permisos de aviso. Los marca el adulto en su página, y los avisos le llegan a él.
- El correo al adulto sale solo, con un enlace de 7 días y una sola respuesta. Es la página `/firmar/<código>` del diseño de menores (2026-12-30), sin plan ni pago: pide el RUT del menor antes de mostrar de quién se trata, muestra los datos enviados, y el adulto escribe su nombre, RUT y parentesco y elige **Autorizar** o **No autorizo**. Recibe una copia.
- **Recepción** ve "Esperando a Ana Ejemplo" en Datos por aprobar, puede reenviar el correo y **no puede aprobar ni crear al socio con esos datos** mientras falte la respuesta. Lo exige la API.
- **"Autorizó en recepción":** si el adulto está presente, recepción escribe su nombre, RUT y parentesco. Queda quién lo registró y cuándo.
- Si el menor ya es socio, mientras tanto sigue entrando y pagando igual.
- Si el menor vuelve a enviar sus datos, la autorización anterior deja de valer y sale un enlace nuevo.
- La casilla del paso 1 y `declaroEdad` desaparecen para los envíos nuevos.

**Cambia el plan de menores (2026-12-30):** su tarea 6 ("Tengo menos de 18 años" en Actualiza tus datos) se reemplaza por este paso.

**Queda para el plan del paso 2:** los límites para que el formulario público no sirva para mandar correos a cualquiera (por RUT, por correo de destino y por gimnasio); la respuesta del formulario, que sigue siendo una sola y no revela quién es socio; y cuánto se guarda una autorización, según la revisión legal (5 años).

**Textos legales:** el aviso de privacidad pasa de "menos de 14 años" a "menos de 18 años", y la autorización usa las partes ya aprobadas sobre los datos, sin plan ni pago. Se muestran al usuario antes de publicar.

## 5. Pruebas del paso 1

Mayor sin casilla en el formulario y en la API; menor sin declarar, rechazado; el día en que cumple 18; fecha vacía, imposible o futura; la bitácora de un mayor, de un menor y de un envío sin fecha.
