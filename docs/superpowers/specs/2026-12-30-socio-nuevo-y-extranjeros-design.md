# Crear socio desde el QR y documentos de extranjeros — diseño (2026-12-30)

Estado: **aprobado por el usuario el 2026-12-30**, con las dos entregas de la §3. Pedido por el dueño de Cosmos.

## 1. Para qué

- Hoy, si quien llena "Actualiza tus datos" no está en Socios, recepción descarta el envío y escribe todo de nuevo en "Nuevo socio".
- Una persona extranjera sin RUT no se puede inscribir, y un RUT de 9 cifras se rechaza por inválido.
- Un RUT provisorio cambia cuando llega el definitivo: COREXA no reconocería a la persona y podría quedar inscrita dos veces.

**Sirve si** recepción inscribe a alguien nuevo sin digitar lo que ya envió, con RUT o sin él, y nadie queda duplicado sin que recepción lo haya decidido.

**No es:** una inscripción automática (recepción siempre decide), una forma de pagar desde el QR ni la autorización de menores de edad, que va en su propio diseño.

**Fallaría si** la página pública dijera quién es socio, o si el aviso de duplicado impidiera inscribir a dos hermanos con el mismo teléfono.

## 2. Caminos

### Crear al socio

| | Qué es | A favor | En contra |
| --- | --- | --- | --- |
| **A (recomendado)** | "Crear como socio nuevo" abre "Nuevo socio" con los datos puestos | Mismas reglas de plan y primer pago, un solo formulario | Un paso más que aprobar |
| B | Se crea al aprobar, con un plan mínimo | Más rápido | Queda sin su primer pago, que es lo normal al inscribirse, y duplica las reglas del alta |
| C | La persona se inscribe sola | Sin trabajo para recepción | Cualquiera podría crear socios falsos |

### Guardar un documento que no es RUT

| | Qué es | A favor | En contra |
| --- | --- | --- | --- |
| **A (recomendado)** | País y número en la ficha, con el "RUT pendiente" que ya existe | Lo que hoy funciona con RUT pendiente sigue igual; al llegar el RUT basta "Completar RUT" | Dos columnas nuevas |
| B | Un solo campo "documento" en vez del RUT | Un modelo más parejo | Cambia ingreso, importación, Excel y eliminación de datos de todos los socios |
| C | Escribir el pasaporte en el campo RUT | Sin cambios en la base | Se pierde la revisión del dígito verificador |

## 3. Dos entregas

1. **Entrega 1:** RUT de 9 cifras, "Crear como socio nuevo" y aviso de posible duplicado. No cambia los textos legales, así que se publica apenas esté probada.
2. **Entrega 2:** "No tengo RUT". Guarda un dato nuevo, y hay que nombrarlo en el aviso de privacidad y en los términos (§9). Se programa después de la primera y **se publica solo con esos textos aprobados**.

## 4. Lo que ve la persona

`/mis-datos/<código>`: el mismo QR y el mismo cartel impreso.

```
Actualiza tus datos
¿Todavía no eres socio? Llénalo igual: recepción terminará tu inscripción.

Nombre · Apellido
RUT  [ 12.345.678-5 ]      Si tienes un RUT provisorio, escríbelo aquí.
[ ] No tengo RUT                                        (entrega 2)
      País del documento [ Elige v ]
      Pasaporte o documento [            ]
Celular · Correo · casillas                              (sin cambios)
```

- La respuesta sigue siendo una sola, "Listo. El gimnasio revisará tus datos.", y el servidor sigue sin consultar los socios.
- "No tengo RUT" reemplaza el campo del RUT. Se envía uno de los dos, nunca ambos ni ninguno.
- El celular sigue siendo chileno: es el que sirve para avisar.

## 5. Lo que ve recepción

**Si hay alguien parecido**, en Datos por aprobar:

```
Juan Ejemplo · enviado hoy 18:20
No hay ningún socio con ese RUT. ¿Es alguna de estas personas?

  Juan Ejemplo · 48.111.111-0 · Plan Mensual
  Mismo nombre, teléfono y correo          [ Es esta persona ]

[ Es otra persona: crear como socio nuevo ]   [ Buscar ]   [ Descartar ]
```

- **"Es esta persona"** abre la comparación que ya existe, con el cambio de RUT marcado. Al aprobar se conserva la ficha, con su plan, pagos y asistencias.
- **Si no hay nadie parecido**, se ve directo "Crear como socio nuevo".
- Si el RUT ya es de un socio, todo sigue como hoy y no se ofrece crear.

**"Crear como socio nuevo"** abre "Nuevo socio" con nombre, apellido, RUT o documento, celular, correo y permisos ya puestos. Recepción elige plan y primer pago, como en cualquier alta. Al guardar, el envío desaparece de la lista. Si cancela, el envío sigue ahí.

**En "Nuevo socio" a mano** se avisa igual antes de guardar: "Ya hay un socio parecido: Juan Ejemplo (mismo teléfono). ¿Es otra persona?", con **Volver** y **Es otra persona, crear**.

## 6. Reglas

**Parecido** es quien tiene el mismo nombre y apellido, el mismo teléfono o el mismo correo, entre todos los socios del gimnasio, también los inactivos. Se muestran hasta 5, primero los que más coinciden, y siempre dice en qué. Nunca impide crear: una familia puede compartir teléfono. La importación de Excel no cambia.

**RUT de 9 cifras:** se acepta con su dígito verificador correcto, en todas las pantallas y en la importación. Como un error de tipeo también puede sumar una cifra, bajo el campo se lee "Tiene 9 cifras: revisa que esté bien escrito".

**Documento (entrega 2)**
- País de una lista (los más frecuentes primero, y "Otro país") y número de 5 a 20 letras o números. Se guarda en mayúsculas y sin espacios, puntos ni guiones.
- Único por gimnasio, país y número.
- Quien tiene documento no tiene RUT. Al **Completar RUT** el documento se borra: ya no hace falta guardarlo.
- Una ficha con documento cuenta como completa, y donde hoy dice "RUT pendiente" se lee "Documento AB123456 (Perú)".
- Se puede buscar por él, corregir en "Editar socio", y sale en una columna nueva al final del Excel de socios.
- **Cartel de ingreso:** también tiene "No tengo RUT", y el celular lo recuerda igual que al RUT. Las respuestas son las mismas de hoy. La tablet y Mi carnet no cambian, porque leen el QR.

**Permisos de WhatsApp y correo:** si recepción no cambia el número o el correo, se guardan con la fecha en que la persona marcó la casilla. Si los cambia o marca otro, con la de ese momento.

**Quién puede:** administrador, staff y entrenador, los mismos que hoy crean socios y revisan los datos. Sin permisos nuevos.

## 7. Datos

**Entrega 1 (migración):** `rut` pasa de 10 a 11 caracteres y acepta hasta 9 cifras en `socios`, `envios_datos` y `gimnasios`, que usan el mismo validador. El RUT provisorio interno de "RUT pendiente" y el de los eliminados no cambian.

**Entrega 2 (migración)**
- `socios`: `documento` y `documento_pais`, ambos o ninguno, y solo con `rut_pendiente`. Índice único parcial por gimnasio. Permiso de actualización por columna, como las demás.
- `envios_datos`: `rut` pasa a opcional y se suman las mismas dos columnas; exactamente uno de los dos. Un reenvío con el mismo documento reemplaza al anterior.
- `eliminar_datos_socio` y `restaurar_socio`: el documento pasa a la papelera con lo demás, se borran sus envíos y, al restaurar, se avisa si ya lo usa otra ficha.

## 8. API y seguridad

- `GET /v1/datos-socio` agrega `parecidos` a cada envío sin propuesta. `GET /v1/datos-socio/:id` devuelve un envío, para llenar "Nuevo socio".
- `POST /v1/socios` recibe dos datos opcionales:
  - `envio: { id, veces }`: crea al socio y borra el envío en la misma transacción, con el turno por gimnasio que ya usa aprobar. Si otra persona ya lo revisó o el socio reenvió, responde igual que hoy y no crea nada.
  - `confirmaNuevo`: sin él, si hay parecidos responde 409 `SOCIO_PARECIDO` y no guarda. El servidor los busca de nuevo: no confía en la pantalla.
- La página pública y el cartel aceptan `rut` o `documento`. Los límites por IP y por RUT cuentan igual los documentos.
- Quien tenga una página abierta al publicar puede seguir enviando su RUT. Solo "Nuevo socio" con alguien parecido pedirá recargar.
- **Auditoría:** el alta desde un envío anota `envioId` y `declaroEdad`. El número de documento nunca va en la bitácora ni en los registros.
- Todo bajo RLS y el gimnasio de la sesión o del código, como hoy. Sin variables de entorno ni dependencias nuevas.

## 9. Textos legales para revisar (solo entrega 2)

- **Aviso de privacidad, "Qué datos guarda":** "Tu RUT o, si no tienes, tu pasaporte u otro documento y su país; tu nombre y teléfono; …". Lo mismo en "Cuánto tiempo" (qué se borra) y "El cartel de ingreso" (qué se pide).
- **Términos, sección 9:** "De los socios: RUT o, si no tienen, pasaporte u otro documento y su país, nombre, teléfono y…". Cambiar los términos obliga a todos los administradores a aceptarlos de nuevo.
- **Páginas públicas de corexa.cl:** las mismas frases.

Conviene juntarlo con lo que pidan los próximos diseños (menores de edad, foto y contrato), para que los administradores acepten una sola vez.

## 10. Pruebas

- RUT de 8 y 9 cifras, dígito incorrecto, 10 cifras; formato con puntos; importación.
- Parecidos por nombre, teléfono y correo, tildes y mayúsculas, inactivos, eliminados, más de 5; familia con el mismo teléfono.
- Crear desde un envío: con y sin primer pago; cancelar; dos personas a la vez; reenvío mientras se llena; RUT que otro registró antes; función apagada.
- Provisorio a definitivo: conserva plan, pagos y asistencias, y no queda duplicado.
- Permisos con la fecha del envío y con la del momento.
- Documento: normalización, repetido, completar RUT, cartel, búsqueda, Excel, eliminar y restaurar.
- La respuesta pública no cambia entre socio y no socio. Aislamiento entre gimnasios y roles.
- E2E en escritorio y celular: envío, creación con primer pago y ficha final.

## 11. Fuera de este diseño

- Autorización de menores de edad: es el siguiente. Mientras tanto sigue la casilla actual de 14 años.
- Teléfonos extranjeros.
- Importar documentos desde Excel.
- Avisar a quien envió sus datos de que ya quedó inscrito. Si aceptó correos, recibe la bienvenida que ya existe.

## 12. Decisiones confirmadas (2026-12-30)

1. Las dos entregas de la §3.
2. "Crear como socio nuevo" abre "Nuevo socio" con los datos puestos (camino A).
3. El documento se borra cuando la persona completa su RUT.
4. El aviso de parecido también aparece en "Nuevo socio" a mano.

## 13. Precisiones de la entrega 1 (2026-12-30)

- **Parecidos** se busca solo cuando no hay una ficha propuesta por RUT. Dos fichas sin apellido y con el mismo nombre cuentan como parecidas: solo avisa.
- **"Es otra persona"** en Datos por aprobar ya responde la pregunta: "Nuevo socio" no la repite, salvo que recepción cambie el nombre, el teléfono o el correo y aparezca otro parecido.
- **Una ficha descartada** con "Es otra persona" no se vuelve a ofrecer mientras el envío está abierto.
- **La dirección** de "Nuevo socio" lleva el id del envío y, si ya se respondió, `otra=<veces>`: la respuesta vale solo para la versión del envío que se vio, y si la persona reenvía se pregunta de nuevo. Los datos se piden a la API y no se guardan en el navegador.
- **Orden al crear desde un envío:** primero se toma el envío y después se revisan el plan y los parecidos. Si algo falla, nada queda guardado y el envío sigue ahí.
- **Dos altas simultáneas** de la misma persona con RUT distintos no se avisan entre sí: queda la regla del RUT único.
- **BAJA de WhatsApp:** un envío anterior a la BAJA de ese celular no activa WhatsApp al crear ni al aprobar, aunque la BAJA esté en otra ficha del gimnasio. La fecha queda en la ficha, y al activarlo ahí se pide confirmar. Un permiso que la ficha ya tenía sigue vigente si cambia su número, como en el diseño de "Actualiza tus datos".
- **No se puede volver atrás la API** si ya hay un RUT de 9 cifras guardado.
