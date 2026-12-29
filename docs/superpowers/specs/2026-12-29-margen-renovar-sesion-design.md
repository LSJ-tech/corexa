# Margen de 30 segundos al renovar la sesión

Aprobado por el usuario el 2026-12-29. Cambia una regla de seguridad (§7 de `CLAUDE.md`).

## 1. Problema

El panel renueva la sesión al abrir o recargar y un minuto antes de que venza el access token. Cada
renovación cambia el refresh token: el anterior queda revocado por `rotacion`.

Si la página se cierra o cambia justo después de pedir la renovación, la API ya cambió el token pero
el navegador no alcanzó a guardar la cookie nueva. La página siguiente manda el token anterior, la API
lo toma por una copia robada, revoca la familia y la persona tiene que volver a ingresar. Pasa lo mismo
con un corte breve de internet: la respuesta se pierde y el reintento, a los 15 segundos, llega con el
token anterior. El bloqueo entre pestañas del panel no lo evita, porque se suelta al cerrar la página.

Reproducido el 2026-12-28. En los registros de producción hay un caso entre el 15 y el 29 de diciembre.

## 2. Regla nueva

Un token ya rotado se acepta de nuevo solo si se cumple todo esto:

1. Se rotó hace **30 segundos o menos** (`MARGEN_RENOVACION_SEGUNDOS`). El plazo cuenta desde la primera
   rotación: volver a usarlo no lo alarga.
2. El token que lo reemplazó **sigue vigente**, es decir, nadie lo ha usado para renovar ni se cerró esa
   sesión.
3. La sesión no venció, y el usuario y el gimnasio siguen activos, igual que en una renovación normal.

Entonces, en una transacción, el reemplazo sin usar se revoca por `rotacion`, se crea otro y el token
anterior queda apuntando a ese. La respuesta es la de una renovación normal. Queda un registro
informativo con el id del usuario, sin auditoría: no es un incidente.

Si falla la 1 o la 2 no cambia nada respecto de hoy: se revoca la familia completa y se audita
(`REUSO_REFRESH`). Si falla la 3, responde como una renovación normal: 401 y, con el usuario o el gimnasio
inactivo, la familia revocada por `desactivacion`.

Dos renovaciones simultáneas con el mismo token pasan por la misma regla: las dos responden 200 y solo
queda vigente un token. Antes, la segunda cerraba la sesión.

## 3. Por qué la detección de robo se mantiene

Nunca hay dos tokens vigentes en una familia. Si alguien usa un token robado dentro del margen, el
token de la persona queda revocado por `rotacion` y sin reemplazo. Cuando ella renueve, saltará la
alarma y se cerrarán las dos sesiones. **El costo:** la alarma no salta al instante, sino en la próxima
renovación de la persona, unos 15 minutos después si tiene el panel abierto o cuando vuelva a abrirlo. Si
ella no vuelve, quien robó conserva la sesión, igual que hoy cuando se roba un token sin usar.

## 4. Alternativas descartadas

- **Entregar otra vez el mismo token nuevo.** Quien robó y la persona tendrían el mismo token y
  renovarían casi al mismo tiempo: podrían seguir dentro del margen una y otra vez sin alarma.
- **Dejar vigentes los dos tokens.** Sesiones paralelas que nadie detecta.
- **`keepalive` en el panel.** Ayuda a que la respuesta llegue, pero la página siguiente puede renovar
  antes y el problema se repite.
- **Exigir el mismo navegador (user agent).** Quien copia la cookie puede copiarlo: no agrega seguridad.

## 5. Límites conocidos

- Si la respuesta se pierde y el navegador tarda más de 30 segundos en darse cuenta, hay que ingresar de
  nuevo.
- Si el pedido abandonado llega a la API después que el nuevo, el token guardado queda revocado y la
  sesión se cierra en la renovación siguiente. Es muy poco probable y es lo que hoy pasa siempre.
- Con dos renovaciones simultáneas vale la última que anotó la base. Si el navegador guarda la cookie de la
  otra, la sesión se cierra en la renovación siguiente. El panel las hace de a una entre pestañas.

Sin migración, sin variables de entorno y sin cambios en el panel.
