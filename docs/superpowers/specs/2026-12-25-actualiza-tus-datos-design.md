# Actualiza tus datos — diseño (2026-12-25)

Estado: **aprobado por el usuario el 2026-12-25**. Se programa después de la lista de rescate, con el plan aprobado.

## 1. Para qué

Un gimnasio que importó socios con datos incompletos hoy los completa ficha por ficha, porque la importación omite a los que ya existen. Aquí **el socio escribe sus propios datos y recepción solo los aprueba**.

**Sirve si** recepción completa una ficha en segundos, sin digitar, y se ve cuántas faltan.

**No es:** una cuenta para el socio, una inscripción de socios nuevos ni una forma de pagar o cambiar de plan.

**Fallaría si** alguien pudiera cambiar los datos de otro, o averiguar si una persona es socia.

## 2. Caminos

| | Qué es | A favor | En contra |
| --- | --- | --- | --- |
| **A (recomendado)** | Un QR y enlace por gimnasio; recepción aprueba | Un solo cartel; sirve aunque falten teléfono y RUT | Alguien tiene que aprobar |
| B | Un enlace personal por socio | COREXA ya sabe quién es | Hay que mandarlos uno a uno, y a muchos les falta el teléfono |
| C | A, pero se guarda solo si coincide | Sin trabajo para recepción | Quien sepa un RUT ajeno podría cambiarle el teléfono |

## 3. Lo que ve el socio

`app.corexa.cl/mis-datos/<código>`, desde el QR de la entrada o el enlace compartido:

```
Gimnasio Ejemplo
Actualiza tus datos
Nombre · Apellido · RUT · Teléfono · Correo (opcional)
[ ] Quiero recibir avisos por WhatsApp
[ ] Quiero recibir avisos por correo
[ Enviar ]      Cómo usamos tus datos
```

- Respuesta única: "Listo. El gimnasio revisará tus datos." Nunca dice si es socio ni muestra lo guardado.
- El RUT y el teléfono se validan en el celular antes de enviar.
- Las casillas parten sin marcar. No marcarlas no quita un permiso dado antes.
- No se piden fecha de nacimiento, sexo, plan ni pagos.

## 4. Lo que ve recepción

Socios → **Datos por aprobar**, con contador:

```
Faltan 214 de 327 fichas por completar            12 por aprobar

Ana Ejemplo · enviado hoy 18:20
Parece ser: Ana Ejemplo (coincide nombre y teléfono)    [Es otra persona]
  RUT        pendiente      → 12.345.678-5
  Teléfono   +56 9 1111 …   → +56 9 2222 …    ( ) dejar  (•) cambiar
  WhatsApp   no             → sí
  Plan [Mensual v]   Vence el [ 15-01-2027 ]   Al día
[ Aprobar ]   [ Descartar ]
```

- COREXA propone al socio por RUT o, si no, por nombre y teléfono, con la misma regla de la importación. Si no está segura, recepción lo busca. **Nunca se aprueba sola.**
- Lo vacío se completa. Lo que ya existe y es distinto queda **sin cambiar** hasta que recepción lo elija.
- Plan y vencimiento se piden solo a quien no tiene plan, y son opcionales. Antes de guardar se ve si queda al día o cuánto debe. No se registra ningún pago.
- Si el RUT ya es de otra ficha, avisa y no deja aprobar.
- Si la persona no está en Socios, se descarta y se inscribe con "Nuevo socio", como hoy.
- Una ficha está completa con apellido, RUT, teléfono y plan.

## 5. Permisos

Aprueban administrador, staff y entrenador: los mismos que hoy editan fichas y asignan el primer plan. El QR lo crean y lo apagan administrador y staff. La función nace **apagada**; la enciende el superadmin por gimnasio, igual que la lista de rescate.

## 6. Seguridad

- Código propio, distinto al del cartel de ingreso: apagar uno no afecta al otro. Cambiar el código deja sin efecto el anterior.
- El gimnasio sale del código, nunca de lo que manda el celular. Tabla nueva con aislamiento por gimnasio, como las demás.
- Límites por IP y por RUT, y un máximo de 500 envíos pendientes por gimnasio. Un nuevo envío con el mismo RUT reemplaza al anterior y se marca "enviado 2 veces".
- Todo queda auditado con identificadores, sin los datos.

## 7. Privacidad

- **Lo enviado se borra al aprobar o descartar**, y lo que nadie revise, a los 30 días. Eliminar los datos de un socio también borra sus envíos.
- El permiso de WhatsApp o correo se guarda con la fecha en que el socio lo marcó.
- **Para la revisión legal**, antes de encenderla: (1) agregar al aviso de privacidad "Si actualizas tus datos con el QR o el enlace del gimnasio, quedan guardados hasta que el gimnasio los revise, y a lo más 30 días"; (2) qué hacer con los menores de edad.

## 8. Pruebas

Coincidencias por RUT, por nombre y teléfono, dudosas y sin coincidencia; dato distinto que no se pisa; RUT de otra ficha; dos personas aprobando el mismo envío a la vez; código apagado o cambiado; límites; misma respuesta para socio y no socio; aislamiento entre gimnasios; roles; borrado a los 30 días; E2E en escritorio y celular.

## 9. Cuándo

Después de la lista de rescate y antes de Mi carnet, en su propia rama y PR.

## 10. Decidido por el usuario (2026-12-25)

1. Camino A.
2. Los entrenadores también aprueban.
3. Lo que nadie revise se borra a los 30 días.

## 11. Precisiones aprobadas con el plan (2026-12-25)

1. Si el socio reenvía mientras recepción revisa, no se aprueba a ciegas: hay que mirar el envío de nuevo.
2. El permiso de WhatsApp o correo vale solo para el número o correo con que se dio. Si recepción deja el anterior, no se anota.
3. Por nombre solo se propone una ficha sin RUT. Si la ficha tiene otro RUT, recepción la busca a mano.
4. Se pide un celular, no un teléfono fijo.
5. Los envíos se borran de verdad: es la única tabla con datos de personas en que la aplicación puede borrar.

## 12. Precisiones al construirla

- El interruptor es una casilla dentro de "Editar datos" del gimnasio, igual que el de la lista de rescate. La lista y el QR comparten la página `/socios/datos`.
- Descartar también exige haber visto el último envío: si el socio volvió a enviar, avisa y no borra nada.
- Un RUT enviado que ya es de otra ficha impide aprobar siempre, aunque no se haya elegido cambiar el RUT.
- Aprobar, descartar, recibir un envío y eliminar los datos de un socio toman turno por gimnasio, para que no se traben entre sí.
- Al eliminar un socio se borran los envíos con su RUT, o con su teléfono y nombre. El apellido se compara solo si la ficha lo tiene. Si la ficha no tiene RUT ni teléfono, no se puede reconocer su envío y se descarta a mano.
- El envío sin revisar vence una hora antes de los 30 días, porque se purga cada hora. Un reenvío reinicia el plazo.
- La deuda se muestra en meses solo en el plan mensual; en los demás, solo el monto.
- Si la ficha elegida está inactiva, se avisa y sigue inactiva al aprobar.
- Para la revisión legal se suma un tercer punto: un permiso de avisos ya dado sigue vigente si recepción cambia el número o el correo por el que envió el socio, aunque no haya marcado la casilla, igual que hoy al editar la ficha.

## 13. Respuestas legales aplicadas (2026-12-28, aprobadas por el usuario)

- Casilla obligatoria "Tengo 14 años o más, o soy su mamá, papá o representante". Sin ella no se envía, tampoco directo a la API, y se pide que envíe su mamá, papá o representante. No se pide ni se guarda la edad; al aprobar, la auditoría anota `declaroEdad`.
- La página avisa: "Si ya aceptaste avisos, llegarán a este número y correo."
- La casilla de WhatsApp dice para qué es: "Acepto que [gimnasio] me escriba por WhatsApp sobre mi plan y mis pagos, y si dejo de venir". "Nuevo socio" y "Editar socio" usan el mismo texto en tercera persona. Los permisos dados antes no cambian.
- Sin migración, y sin cambios en el aviso de privacidad ni en los términos.

## 14. Correo obligatorio (2026-12-28, pedido y aprobado por el usuario)

El correo pasa a ser el canal de los avisos y WhatsApp queda como refuerzo.

- El correo es obligatorio en la página del QR, igual que la casilla "Acepto recibir por correo los avisos de mi plan y mis pagos". Sin uno de los dos no se envía, tampoco directo a la API, y la página dice cuál falta.
- La casilla de WhatsApp sigue siendo opcional y ahora lo dice.
- El permiso sigue siendo libre porque el formulario es voluntario: quien no quiera correos actualiza sus datos en recepción, y el mensaje de la casilla se lo dice. Se guarda con su fecha, como antes, y se retira en recepción.
- No cambian "Nuevo socio", "Editar socio" ni la importación. Los envíos recibidos antes, sin correo o sin permiso, se siguen aprobando.
- El WhatsApp que recepción manda a mano (ficha, Morosos y "Por cobrar") deja de repetir el correo: un solo texto para vencidos y morosos, que ofrece ayuda para ponerse al día.
- Quien tenga la página abierta al publicar y no haya dado su correo recibirá un error al enviar; se resuelve recargando.
- Sin migración ni cambios en los textos legales.
