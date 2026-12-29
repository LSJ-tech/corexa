# Mi carnet — diseño (2026-12-25)

Estado: **aprobado por el usuario el 2026-12-25**, con las recomendaciones de la §11.

## 1. Para qué

Que el socio tenga su QR de ingreso en el celular con un toque, sin buscar el correo ni andar con una tarjeta impresa.

**Sirve si** el socio llega a la entrada, abre "Mi carnet" desde su pantalla de inicio y la tablet lo lee a la primera.

**No es:** una cuenta con contraseña, una app de las tiendas ni una forma de marcar el ingreso desde lejos.

**Fallaría si** alguien pudiera ver el carnet de otro, o si el socio abriera el ícono y llegara al ingreso del panel.

## 2. Lo que hay hoy

- Cada socio ya tiene su QR. Lo recibe como imagen por correo o en una tarjeta impresa.
- **El QR del socio solo lo lee la tablet de la entrada** (`/tablet`). El cartel funciona al revés: el socio lo escanea y escribe su RUT. **Un gimnasio que usa solo el cartel no gana nada con Mi carnet.**
- Si hoy un socio agrega una página de COREXA a su pantalla de inicio, en Android el ícono abre el panel, porque el sitio tiene una sola configuración de instalación.

## 3. Caminos

| | Qué es | A favor | En contra |
| --- | --- | --- | --- |
| **A (recomendado)** | Una página con enlace personal, que se agrega a la pantalla de inicio | Sin tiendas ni contraseñas; el QR se actualiza solo | Necesita internet al abrirla |
| B | Apple Wallet y Google Wallet | Se ve sin internet | Cuesta USD 99 al año por Apple y exige cuentas de empresa; descartado el 2026-12-14 |
| C | Seguir con la imagen del correo | Nada que construir | Es el problema de hoy |

Para cuando no haya señal, la página de A tiene "Guardar imagen": el QR queda en las fotos del celular.

## 4. Lo que ve el socio

`app.corexa.cl/carnet/<código>`:

```
        Gimnasio Ejemplo
          Hola, Ana

        ┌─────────────┐
        │             │
        │   (el QR)   │
        │             │
        └─────────────┘
   Muéstralo en la entrada

  Tu plan vence el 15-01-2027
  [ Pagar ]        (solo si corresponde)

  Guardar imagen · Agregar a tu pantalla de inicio
```

| Situación | Qué se ve |
| --- | --- |
| Al día o por vencer | QR y "Tu plan vence el…" |
| Vencido o moroso | QR y "Tu plan venció el…", sin monto |
| Congelado o sin plan | QR y "Pasa por recepción" |
| Inactivo | Sin QR: "Pasa por recepción" |
| Enlace cambiado, datos eliminados, gimnasio desactivado o función apagada | "Este carnet no está disponible. Pide uno nuevo en recepción." |

- Solo el nombre de pila, igual que en la página de pago. Nunca apellido, RUT, teléfono ni correo.
- El botón **Pagar** lleva al enlace de pago que ya existe. Aparece solo si el gimnasio tiene cobro en línea (Pro) y el plan está por vencer, vencido o moroso.
- **Agregar a la pantalla de inicio:** en Android, un botón cuando el navegador lo permita. En iPhone, los pasos para hacerlo, y si se abrió dentro de otra app, el aviso de abrirlo en Safari. El ícono abre siempre el carnet, nunca el panel.

## 5. Lo que ve recepción

En la ficha, la tarjeta "Código de acceso" pasa a llamarse **Mi carnet** y suma:

- **Copiar enlace** y **Enviar por WhatsApp**, con el mensaje listo y solo si el socio aceptó WhatsApp.
- El correo con el QR (bienvenida, individual y masivo) suma el botón **Abrir mi carnet**.
- **Cambiar código** cambia juntos el QR y el enlace. Si solo cambiara el QR, quien tenga el enlace viejo vería el nuevo. (Desde el 2026-12-29 se puede elegir: §14.)

Lo usan los mismos que hoy manejan el código: administrador, staff y entrenador.

## 6. Seguridad

- El enlace lleva un código propio, distinto del QR y del enlace de pago: quien fotografíe el QR no puede abrir la página ni pagar.
- El gimnasio y el socio salen del código, nunca de lo que manda el celular. El código vive en la ficha del socio (`socios.codigo_carnet`), con el mismo aislamiento por gimnasio que el del QR (ver §12).
- Eliminar los datos de un socio deja sin efecto su enlace.
- El límite por conexión tiene que ser holgado, porque muchos socios comparten el wifi del gimnasio. El código es de 122 bits: adivinarlo no es posible.
- La página no se guarda en el celular, no aparece en buscadores y no manda su dirección a otros sitios.
- Los registros y la auditoría nunca llevan el código.
- **Riesgo que sigue igual:** un socio puede prestar su QR, como hoy la imagen. La tablet muestra el nombre de pila al leerlo.

## 7. Encenderla

Interruptor por gimnasio que solo maneja el superadmin, **apagado al publicar**, igual que las dos funciones anteriores. Apagado, los correos y la ficha quedan como están.

## 8. Privacidad

No se guardan datos nuevos del socio ni hay un uso nuevo: el aviso ya menciona el ingreso al gimnasio. Propongo que la revisión legal lo confirme, sin detener la construcción.

## 9. Pruebas

Código cambiado, inexistente y de otro gimnasio; cada situación del plan; socio inactivo, eliminado y restaurado; gimnasio desactivado; función apagada; botón de pagar con y sin Pro; correo con y sin la función; aislamiento y roles; que el ícono abra el carnet y no el panel; E2E en escritorio y celular.

**A mano, antes de encenderla:** la tablet real leyendo el QR desde la pantalla de un celular, y agregar el ícono en un iPhone y en un Android reales. Ninguna de las dos se ha probado.

## 10. Lo que no incluye

- Que la tablet aplique el bloqueo del ingreso con deuda: se hizo aparte el 2026-12-28.
- Un QR que cambie cada cierto tiempo para que no se pueda prestar.
- Marcar el ingreso desde el celular.

## 11. Decisiones para el usuario

1. ¿El gimnasio usa o usará la tablet en la entrada? Si usa solo el cartel, conviene no encenderle Mi carnet todavía.
2. ¿Se muestra la fecha de vencimiento del plan? Recomiendo que sí.
3. ¿Se muestra el botón Pagar a los gimnasios Pro? Recomiendo que sí.
4. ¿Va en Básico y Pro, o solo en Pro? Recomiendo los dos: no tiene costo por uso.

Aprobadas las recomendaciones 2, 3 y 4 el 2026-12-25. La 1 se revisa por gimnasio antes de encender.

## 12. Precisiones aprobadas con el plan (2026-12-25)

1. El código del enlace es una columna de `socios`, no una tabla nueva: todos tienen enlace desde el primer día y "Cambiar código" cambia los dos de una sola vez.
2. Con la función encendida, el envío masivo también llega a quienes ya recibieron el QR y todavía no su enlace.
3. Si el socio no tiene enlace de pago y corresponde mostrar el botón, se crea al abrir el carnet.

## 13. Precisiones de la construcción (2026-12-25)

1. **Pagar no aparece a quien tiene un cobro automático en curso (activo o pausado):** pagar a mano duplicaría el cargo que viene. Es la misma regla con que la página de pago dice "no necesitas pagar aquí".
2. El envío a todos usa una clave distinta a la del QR, para que el proveedor de correo no descarte el mensaje nuevo como repetido.
3. Si cambian el código mientras un correo está saliendo, ese envío no queda anotado: el socio recibió uno que ya no sirve.
4. En Asistencia, el envío a todos dice "tienen el envío pendiente" y "Enviar los pendientes", con la función encendida o apagada. El texto anterior ("todavía no lo reciben") sería falso para quien ya tiene el QR.
5. Al volver a la página, el carnet se pide de nuevo sin borrar el que se ve. Si no hay conexión, queda el QR que ya estaba en pantalla; nada se guarda en el celular.
6. El envío a todos se detiene si se agota el cupo diario de correos; los que faltan siguen pendientes.
7. Cambiar el código no cambia el enlace de pago: son dos códigos distintos, y ese puede estar en correos ya enviados. Si se filtró el carnet de alguien que veía "Pagar", hay que generar también un enlace de pago nuevo.
8. En iPhone, "Guardar imagen" abre la hoja de compartir, desde donde se guarda en Fotos.

## 14. Cambiar solo el QR (2026-12-29, pedido y aprobado por el usuario)

Hasta ahora "Cambiar código" cambiaba juntos el QR y el enlace, así que el socio tenía que volver a agregar el ícono aunque solo hubiera perdido la tarjeta impresa. El ícono abre el enlace, y el enlace pide el QR cada vez: si el enlace no cambia, muestra el QR nuevo sin que el socio haga nada.

Con Mi carnet encendido, la ventana "¿Cambiar el código?" ofrece dos acciones. En las dos, el QR anterior, la tarjeta impresa y las fotos dejan de servir de inmediato.

| Acción | Cuándo | Qué pasa con el enlace y el ícono |
| --- | --- | --- |
| **Cambiar solo el QR** | Perdió la tarjeta o anda circulando una foto de su QR | Siguen sirviendo y muestran el QR nuevo la próxima vez que se abren |
| **Cambiar QR y enlace** | El enlace le llegó a otra persona o perdió el celular | Dejan de servir: necesita el enlace nuevo y agregar el ícono otra vez |

1. **Ninguna viene elegida.** Cada acción tiene su botón y su explicación: quien tenga el enlace ve también el QR nuevo, así que elegir la primera cuando se filtró el enlace no arregla nada, y no debe pasar por descuido.
2. **La API** recibe un `alcance` opcional (`qr` o `qr_y_enlace`). Sin él cambian los dos, como siempre: es lo más seguro y es lo que manda un panel que quedó abierto desde antes.
3. **Con la función apagada cambian siempre los dos** y la ventana queda como estaba. Si no, un enlace antiguo volvería a servir al encenderla de nuevo.
4. Al cambiar solo el QR se conserva la marca de que el enlace ya se envió: "Enviar los pendientes" no le escribe de nuevo a quien ya lo tiene. La imagen del QR que trae ese correo deja de servir, pero su botón "Abrir mi carnet" sigue funcionando.
5. La clave del envío a todos se calcula con los dos códigos. Con el del enlace solo, un correo repetido tras cambiar el QR se descartaría por igual al anterior.
6. La auditoría anota el alcance, nunca los códigos. Sin migración ni permisos nuevos.

Se descartó que el enlace viejo lleve al nuevo: quien lo tuviera seguiría viendo el QR.
