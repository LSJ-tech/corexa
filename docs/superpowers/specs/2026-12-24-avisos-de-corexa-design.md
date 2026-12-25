# Avisos de COREXA

Diseño del 2026-12-24, **aprobado por el usuario el mismo día**, con los agregados de la §10; lo que quedó distinto al construirlo está en la §11. Plan: `docs/superpowers/plans/2026-12-24-avisos-de-corexa.md`.

Correos que hoy no existen: a cada gimnasio, antes de que venza su mensualidad de COREXA; y al superadmin, cuando algo falla o espera su respuesta.

No confundir con los recordatorios de cobranza, que van a los socios de cada gimnasio.

## 1. Para qué

- Un gimnasio solo sabe que su mensualidad vence si entra a _Mi suscripción_. El superadmin termina cobrando a mano.
- Las fallas quedan en los registros del servidor, que nadie mira. El superadmin se entera por un cliente.

**No se hace ahora:** suspender solo, avisar por WhatsApp o al celular, una franja en el panel del gimnasio, ni un servicio externo de monitoreo. Los pagos por revisar de los socios los sigue viendo cada gimnasio.

**Sería un fracaso si** se le cobra a quien ya pagó, si un aviso llega dos veces, si un correo lleva datos de socios, si llegan tantas alertas que se dejan de leer o si una falla al avisar frena los cobros, los recordatorios o la API.

## 2. Caminos considerados

| Camino                                                              | A favor                                                                          | En contra                                                                                                                |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **A. La tarea diaria y el correo que ya existen (elegido)**         | Sin servicios, costos ni variables nuevas; nada sale a otra empresa               | Si el correo no funciona, no puede avisarlo por sí solo (se cubre con Render, §4)                                        |
| B. Servicio externo de monitoreo                                    | Más detalle de cada error                                                        | Habría que mandarle información de los errores, y es otra cuenta que mantener                                            |
| C. Solo los avisos de Render                                        | Nada que construir                                                               | No dice qué gimnasio ni qué paso falló, no ve los errores de la API ni la base caída, y no sirve para los vencimientos   |

## 3. Correos al gimnasio

Los reciben los administradores activos, uno cada uno. Nunca el acceso de soporte.

| Aviso            | Cuándo sale                                                                        |
| ---------------- | ---------------------------------------------------------------------------------- |
| Por vencer       | 5 días antes de `vigente_hasta`; se recupera hasta el día anterior                 |
| Vencimiento      | El día que vence, si sigue sin pagar; se recupera hasta 7 días después             |
| Fin de la prueba | 3 días antes de `prueba_hasta`, si nunca ha pagado; se recupera hasta ese mismo día |

- Cada uno sale **una sola vez** por fecha y por administrador, entre las 9:00 y las 20:59 de Chile. Nunca coinciden dos el mismo día.
- "Se recupera" quiere decir que, si la tarea no corrió o ese día no correspondía enviarlo, sale en cuanto se pueda dentro del plazo.
- **No sale** si el gimnasio está desactivado, suspendido o cancelado, si no hay nada que cobrar, o si hay una transferencia avisada, un pago en línea abierto o por revisar, o un pedido de Pro sin resolver. Se revisa justo antes de enviar.

```
Asunto: Tu mensualidad de COREXA vence el 25-01-2027

Hola Ana, la mensualidad de COREXA de Gimnasio Ejemplo vence el 25-01-2027.

  Plan           Básico
  Monto          $39.990
  Cubre hasta    25-02-2027

  [ Ir a Mi suscripción ]

Si ya pagaste, no tienes que hacer nada. COREXA nunca te pide
contraseñas ni datos de tu tarjeta por correo.
```

- El segundo dice "vence hoy", o "venció el 25-01-2027" si se recupera después. Ya vencida, el rótulo del monto es "Si pagas hoy", porque puede cambiar cada día.
- El monto y la fecha salen de `cobroDeUnMes`, igual que en _Mi suscripción_.
- Sin datos bancarios y sin enlaces que entren sin contraseña.
- Si no hay sesión abierta, el botón pide entrar y después lleva a _Mi suscripción_. Hoy el panel lleva siempre al Inicio.

Hay **un interruptor para todos los gimnasios**, apagado por defecto. Encenderlo no envía nada en el momento: los avisos salen en la siguiente ejecución de la tarea, que puede ser esa misma mañana.

## 4. Correos al superadmin

Llegan a un "correo para alertas", una sola dirección que él escribe en Planes comerciales. Sin ella no hay alertas. No dependen del interruptor de los gimnasios. Llevan nombres de gimnasios, montos de la mensualidad de COREXA, cantidades y tipos de error. **Nunca datos de socios.**

**Resumen de la mañana.** Como máximo uno por día, desde la ejecución de las 9:00, y solo si hay algo:

- _Espera tu respuesta_: transferencias avisadas, pedidos de Pro y pagos de COREXA por revisar. Se repite cada mañana hasta que se resuelve.
- _Falló desde el último resumen_ (hasta 48 horas atrás): errores de la tarea, recordatorios o avisos que no salieron, cupo de correos agotado, una ejecución que se cortó a la mitad, o una cuenta de Mercado Pago que perdió la autorización (la de COREXA o la de un gimnasio). Se informa una vez.
- Una falla pasajera de Mercado Pago no se informa si en la última ejecución ya no estaba.

**El sistema da errores.** El primer error 500 de la API manda un correo. Los de la hora siguiente se cuentan, y al cumplirse sale otro solo si hubo más. Llevan la ruta sin códigos ni ids, el tipo de error y el número de solicitud, para buscarla en los registros. También cubre la base de datos caída, porque la dirección queda en memoria.

**La tarea no corrió.** La API revisa cada hora; si ninguna ejecución ha llegado al final en 26 horas, manda un correo por día.

**Lo que COREXA no puede avisar sola:** que la API esté caída o que el correo no funcione. Para eso, Render queda con "Only failure notifications", que usa su propio correo. Y si el resumen no se puede enviar, la tarea termina en falla a propósito, para que avise Render.

## 5. Planes comerciales

```
Avisos por correo

[ ] Avisar a los gimnasios cuando vence su mensualidad
    5 días antes y el día que vence. En prueba, 3 días antes.

Correo para alertas  [ nombre@ejemplo.cl          ]  [ Guardar ]
    Fallas del sistema y pagos que esperan tu respuesta.

[ Enviarme una muestra ]
```

- La muestra manda al correo para alertas un aviso de vencimiento y una alerta, con datos ficticios. Sin correo guardado, el botón está desactivado.
- La ficha de cada gimnasio muestra el último aviso: "Aviso de vencimiento enviado el 20-01-2027".

## 6. Cómo se construye

- **Módulo propio**, `apps/api/src/modules/avisos-corexa/` (`modules/avisos` son los avisos al celular). Qué aviso corresponde hoy es una función pura en `packages/shared`, junto al estado de la suscripción.
- **Tabla `avisos_corexa`:** gimnasio, usuario, tipo, fecha, estado (`pendiente`, `enviando`, `enviado`, `fallido`), intentos, error e id del proveedor. Única por usuario, tipo y fecha. La fila se reserva **antes** de llamar al proveedor. Hasta 3 intentos, todos el mismo día y con la misma clave de idempotencia, que es lo que evita un duplicado; si se agota el cupo, no gasta intentos y sale al día siguiente.
- **Seguridad por filas:** la escribe solo el contexto `app.corexa` del gimnasio y la lee además el superadmin. El gimnasio no la ve.
- **Ajustes:** dos claves nuevas en `ajustes_plataforma`. Hoy la política deja leer todas sus filas a la sesión de cualquier gimnasio, porque lo que hay está para mostrárselo; cambia para que el correo de alertas lo lean solo el superadmin y `app.corexa`. La auditoría anota que cambió, sin la dirección.
- **Orden de la tarea:** cobros, avisos a gimnasios, recordatorios a socios y resumen. Los avisos van antes que los recordatorios para que no los deje fuera el cupo de correos. Una falla en un paso no detiene a los demás.
- **Fallas de la tarea:** cada ejecución guarda en `ejecuciones_job.resumen` la lista de lo que falló (paso, gimnasio y tipo de error, hasta 50) y si envió el resumen. No necesita migración.
- **Errores de la API:** el conteo vive en memoria, como los límites por IP. Con más de una instancia habría que moverlo.
- **Destino después de entrar:** el panel lo recuerda en esa pestaña, solo al llegar sin sesión y solo si es una página del menú que el rol puede ver. Al cerrar sesión se borra. También arregla el correo de solicitudes por aprobar.
- `eliminar_gimnasio_vacio()` borra también los avisos del gimnasio.
- Una migración, sin variables nuevas. La API anterior funciona con la base migrada.

## 7. Límites aceptados

- Si el servidor se reinicia, el conteo de errores parte de cero y puede salir un correo de más.
- Anular un pago devuelve el vencimiento anterior, pero no repite el aviso que ya se envió para esa fecha.
- Si un pago en línea sigue sin resolverse dos días después de que venció su página de pago, el gimnasio recibe el aviso igual. Por eso el correo dice que no haga nada si ya pagó.
- Si un gimnasio abre la página de pago y no paga, su aviso espera a que ese cobro venza: sale unas horas después o al día siguiente, si sigue dentro de su plazo. Si era el último día, ese aviso ya no sale.
- Las alertas cubren la API y la tarea diaria. Una falla que ocurra solo en el panel (en el navegador o en su servidor) no llega.
- Si no se sabe si el resumen de la mañana salió (el proveedor no respondió o la tarea se cortó justo después de enviarlo), la siguiente ejecución lo manda otra vez.
- Lo que la API anote en los pocos segundos entre que el resumen se arma y la ejecución se cierra no sale en ningún resumen.

## 8. Pruebas

- **Unitarias:** qué aviso corresponde en cada borde (6, 5, 1 y 0 días antes; 1, 7 y 8 después; prueba; sin pagos), textos de los correos, conteo de errores por hora.
- **Integración:** una sola vez aunque la tarea corra cinco veces; recuperar un día perdido; cada motivo para no enviar; interruptor apagado; un gimnasio no recibe lo de otro; permisos de la tabla y del ajuste; el resumen sale solo si hay algo y no lleva datos de socios; una falla del correo no detiene la tarea.
- **E2E:** la tarjeta de Planes comerciales y el enlace a _Mi suscripción_ sin sesión, en escritorio y celular.

## 9. Antes de encenderlo

1. En Render, dejar "Only failure notifications".
2. Guardar el correo para alertas, pedir la muestra y ver que no caiga en spam.
3. Mirar en Gimnasios quién vence dentro de 5 días, venció hace 7 o menos, o termina su prueba dentro de 3: a esos les llega en la siguiente ejecución de la tarea, esa misma mañana o la siguiente.
4. Confirmar el primer aviso real con el gimnasio de prueba.

## 10. Detalles agregados al escribirlo

Van más allá de lo conversado; el usuario los aprobó junto con el plan:

1. Recuperar un aviso perdido, hasta 7 días después del vencimiento (§3).
2. Llevar a _Mi suscripción_ después de iniciar sesión (§3).
3. Incluir en el resumen las transferencias avisadas y los pedidos de Pro (§4).
4. Terminar la tarea en falla si el resumen no se pudo enviar (§4).
5. Mostrar el último aviso en la ficha del gimnasio (§5).

## 11. Lo que quedó distinto al construirlo

1. Los pagos de COREXA por revisar se cuentan de cualquier gimnasio, también suspendido o cancelado: esa plata ya llegó. Las transferencias y los pedidos de Pro, solo de gimnasios activos.
2. Una cuenta de Mercado Pago que perdió la autorización se informa una vez por conexión, aunque la tarea la reintente cada día.
3. Si se agota el cupo de correos, el aviso sale en la siguiente ejecución con cupo, que puede ser del mismo día.
4. La muestra manda un aviso de vencimiento y un resumen (la §5 decía "una alerta").
5. Si el superadmin cambia el correo para alertas, el siguiente error avisa al instante a la dirección nueva. El aviso de la tarea detenida sigue siendo uno por día: si ya salió, la dirección nueva lo recibe al día siguiente.
6. La alerta de la tarea diaria no cuenta como terminada una ejecución fuera del horario de envío. Cada día hay una o dos antes de las 9:00, que solo revisan cobros: contarlas escondería que las demás se están cortando.
7. El correo con los errores de la hora muestra los 10 más repetidos y dice cuántos más hubo.
8. Encender el interruptor puede enviar los primeros avisos esa misma mañana. La §3 y la §9 decían "la mañana siguiente"; ya están corregidas.
9. Un gimnasio con un pago en línea abierto no recibe el aviso hasta que ese pago se resuelva, para no cobrarle a quien quizás ya pagó. Se espera hasta dos días después de que venció su página de pago (§7).
10. Si el correo del primer error no sale, ese error va en el de la hora. Si el de la hora tampoco sale, queda solo en los registros.
