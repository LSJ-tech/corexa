# Borrado automático de datos antiguos — diseño (2026-12-27)

Estado: **aprobado por el usuario el 2026-12-27**, con las cinco decisiones de la §11. Plan: `docs/superpowers/plans/2026-12-27-borrado-automatico.md`.

## 1. Para qué

La política de privacidad promete plazos que hoy COREXA no cumple sola: las sesiones, la bitácora y las cuentas del panel se guardan para siempre.

**Sirve si** cada plazo se cumple sin que nadie se acuerde, y si una persona que pide borrar su cuenta queda borrada dentro de los 30 días prometidos.

**No es:** borrar socios ni pagos. Los socios que piden eliminar sus datos ya tienen su propio camino.

**Fallaría si** borrara algo reciente, si dejara un pago sin saber quién lo recibió, o si cambiara un cobro porque desapareció un registro que el sistema consultaba.

## 2. Qué se borra y cuándo

| Dato | Plazo | Qué pasa |
| --- | --- | --- |
| Sesiones, con su IP y navegador | 6 meses desde que se crearon | Se borran. Una sesión vigente no se toca |
| La IP anotada en la bitácora (bloqueos por clave, claves restablecidas) | 6 meses | Se quita la IP; el registro queda |
| Bitácora de acciones del panel | 2 años | Se borra, salvo la excepción de §4 |
| Cuentas de un gimnasio que dejó COREXA | 2 años desde que se canceló | Ver §5 |
| Correo para el cobro automático de un socio | 90 días desde que se canceló ese cobro | Se vacía; el resto queda |

Los plazos quedan escritos en la base y no se pueden cambiar desde la aplicación.

**Al publicarlo no borra nada:** la base parte el 2026-11-27. Lo primero en cumplir un plazo sería el correo de un cobro automático cancelado, no antes de fines de marzo de 2027; las sesiones, a fines de mayo de 2027, y la bitácora, a fines de noviembre de 2028. Hay tiempo para verlo funcionar antes de que importe.

## 3. Caminos

| | Qué es | A favor | En contra |
| --- | --- | --- | --- |
| **A (recomendado)** | Funciones de la base con el plazo fijo, llamadas por la tarea diaria y el servidor | Igual que la papelera de socios; la aplicación sigue sin poder borrar la bitácora | Cambiar un plazo exige una migración |
| B | Dar a la aplicación permiso para borrar | Menos SQL | Un error de programación podría borrar bitácora reciente |
| C | Borrar a mano cada cierto tiempo | Nada que programar | Depende de acordarse; es lo que hay hoy |

## 4. La bitácora

Se revisó cada consulta que lee la bitácora:

| Quién la lee | Si falta un registro de más de 2 años |
| --- | --- |
| Cobro automático: si un cobro llegó a activarse, y si una subida de precio ya se avisó | **Rompe algo:** la ficha dejaría de mostrarlo, y una subida ya avisada volvería al monto anterior |
| Solicitudes antiguas de precio especial | Solo importa si una solicitud lleva más de 2 años pendiente |
| Rechazos de Mercado Pago al renovar la conexión | Se vuelve a anotar uno. Sin efecto en los cobros |
| Tope diario de invitaciones | Solo mira el día de hoy |

**Excepción:** `cobro_automatico.activar` y `cobro_automatico.monto` se conservan. Los escribe el sistema, no llevan nombre de nadie, y solo tienen fechas y montos.

Lo que tiene que probarse por más tiempo no vive en la bitácora, sino en su propia tabla: quién aceptó los términos, cuándo dio permiso cada socio y cuándo pidió la BAJA, y quién registró o anuló cada pago.

## 5. Las cuentas del panel

Un pago guarda quién lo recibió, así que la cuenta no siempre se puede borrar entera:

- **No registró nada:** se borra la cuenta completa.
- **Registró algo:** queda solo el nombre. Se borran el correo, la clave, las sesiones, los enlaces para restablecer la clave y los avisos en sus aparatos. La cuenta queda desactivada para siempre.

También se quita su correo de la bitácora, donde hoy queda anotado al crear, editar o eliminar un usuario, y al crear el gimnasio.

**Cuándo ocurre:**

1. **Sola,** a los 2 años de cancelada la suscripción del gimnasio. Si el gimnasio vuelve antes, el plazo se anula. Suspender no cuenta, y un gimnasio sin suscripción registrada tampoco: esos se revisan a mano.
2. **A pedido,** con un botón del superadmin en los usuarios del gimnasio: **Eliminar sus datos**. Aparece solo si la cuenta está desactivada, y pide escribir el nombre para confirmar. **No se puede deshacer.**

En la lista de usuarios se ve el nombre y "Datos eliminados", sin botones.

## 6. Cómo funciona

- **Cuatro funciones de purga** (`SECURITY DEFINER`, sin parámetros, sin permiso para `PUBLIC`), como `purgar_papelera_socios()`: sesiones e IP, bitácora, cuentas y correos de cobro.
- **Una función para una cuenta,** que usan la purga y el botón. Exige ser superadmin y el gimnasio del contexto cuando viene del botón. Rechaza a un superadmin, a un usuario de soporte y a una cuenta activa.
- **"No registró nada" lo decide la base,** intentando borrar: si otra tabla la nombra, la llave foránea lo impide y se pasa a dejar solo el nombre. Es lo que ya hace `eliminar_usuario_sin_actividad()`.
- **El correo borrado** se reemplaza por `<id>@eliminado.invalid`, porque la columna exige un valor único. El dominio `.invalid` no existe, así que nunca puede llegarle un correo a alguien. La clave se reemplaza por un valor que no coincide con ninguna.
- **Orden de las sesiones:** cada una apunta a la que la reemplazó. Se borran en una sola instrucción por fecha de creación, así nunca queda una apuntando a otra borrada.
- **Índices nuevos** por fecha en `sesiones` y `auditoria`, para no recorrer toda la tabla en cada pasada.
- **Cuándo corre:** donde ya corre la purga de la papelera (la tarea diaria y, cada hora, el servidor).
- **Qué deja:** en el registro del servidor, cuántos borró, nunca de quiénes. Eliminar una cuenta queda en la bitácora como `usuario.datos_eliminados`, sin nombre ni correo.
- **Si una purga falla,** las demás siguen y el registro dice cuál falló. Hoy solo nombra la papelera; se corrige aquí.

**Las copias de seguridad** conservan lo borrado hasta 3 días más, como ya dice la política.

## 7. Si algo sale mal

Una vez pasados los 3 días de copias, lo borrado no se recupera. Por eso:

- Los plazos no son parámetros: ningún error de la aplicación puede pedir "borra lo de ayer".
- Antes de publicar se cuenta en producción, solo leyendo, cuántas filas borraría cada función. Tiene que dar cero.
- La primera publicación lleva solo las purgas. El botón va después, en otra.

## 8. Pruebas

En la base de prueba, con fechas inventadas:

- Cada plazo un día antes (no borra) y un día después (borra).
- Una sesión vigente de una familia de más de 6 meses sigue funcionando; una cadena de sesiones se borra sin error.
- La bitácora de más de 2 años se borra en todos los gimnasios y en la plataforma; las dos excepciones quedan, y el cobro automático se ve y se comporta igual.
- Una cuenta con pagos conserva el nombre en ellos; una sin nada desaparece; ninguna puede volver a entrar ni recuperar su clave.
- Gimnasio cancelado hace 2 años, cancelado y reactivado, suspendido y sin suscripción.
- El correo borrado no queda en ninguna tabla ni en la bitácora.
- La aplicación sigue sin poder borrar directamente sesiones, bitácora ni usuarios.
- Un administrador no puede usar el botón, y el superadmin no puede usarlo con una cuenta de otro gimnasio que el elegido.
- Si una purga falla, las otras corren y el registro dice cuál.

## 9. Etapas

1. **Las purgas** y el registro de fallas. Un PR.
2. **El botón** "Eliminar sus datos". Otro PR.

## 10. Lo que no incluye

- **Borrar a los socios de un gimnasio que se va.** Ya se decidió hacerlo a mano. Un detalle a tener presente: **cancelar la suscripción corta el acceso de inmediato**, así que para dar los 30 días prometidos hay que cancelar en COREXA recién cuando se cumplan.
- Borrar pagos, ingresos o membresías.
- El historial de avisos enviados y el de la tarea diaria, que no tienen un plazo prometido.

## 11. Decisiones para el usuario

1. **¿Conservar los dos registros del cobro automático más allá de 2 años?** Recomiendo que sí: sin ellos, un cobro podría volver a un precio anterior.
2. **¿Contar los 2 años de las cuentas desde que se cancela la suscripción?** Recomiendo que sí. Suspender no cuenta, porque el gimnasio puede volver.
3. **¿Quitar también la IP de la bitácora a los 6 meses?** Recomiendo que sí: la política promete ese plazo para la IP.
4. **¿El botón para borrar una cuenta a pedido?** Recomiendo que sí: sin él, cada solicitud habría que resolverla programando.
5. **Cambiar una frase de la página de eliminación:** dice "Si registraste pagos, conservaremos tu nombre en ellos". Pasaría a "Si registraste pagos u otras acciones, conservaremos tu nombre en ellas". Es lo que hará el sistema.

## 12. Precisiones al construirlo (2026-12-27)

- **Quién queda solo con el nombre:** además de lo que impide una llave foránea (§6), quien actuó en la bitácora sobre algo ajeno (editar un plan o un socio) conserva el nombre, porque la bitácora no tiene llave hacia las cuentas. Quien solo tiene registros sobre su propia cuenta se borra entero.
- **Correos del administrador en la bitácora:** `admin` y `adminEmail` se quitan solo si son correos que tuvo esa cuenta; los de otro administrador quedan.
- **El gimnasio debe seguir cerrado:** la purga de cuentas exige además que el acceso del gimnasio esté cerrado, porque "Abrir el acceso" no anula la cancelación. Al volver a cerrar el acceso, los 2 años parten de nuevo desde ese día (decisión del usuario, 2026-12-28): `suscripciones.cancelada_en` pasa a la hora del cierre y la fecha anterior queda en la bitácora. Cerrar uno que ya estaba cerrado no mueve la fecha.
- **Una cuenta que se borra entera no deja su nombre:** además del correo, se quitan su nombre y la IP de los registros sobre ella misma (la IP, también si queda solo con el nombre). De los datos del gimnasio se quita el nombre del administrador junto con su correo, también si la cuenta queda solo con el nombre.
