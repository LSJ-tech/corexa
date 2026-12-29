# Tablet de entrada: activarla con un código y dejarla a pantalla completa

Fecha: 2026-12-29. Pedido y aprobado por el usuario ese día.

Amplía el §4.2 de `2026-11-28-asistencia-design.md` (cómo se activa la tablet) y no cambia nada de cómo se registra un ingreso.

## 1. Por qué

1. **Para activar la tablet hay que iniciar sesión en ella.** Es incómodo escribir ahí el correo y la contraseña del administrador, y es riesgoso: el navegador ofrece guardarla en un equipo que queda en la puerta.
2. **La tablet no queda dedicada a los ingresos.** Se ve como una página más del navegador, con su barra de direcciones, así que cualquiera puede abrir otra cosa. El ícono de COREXA abre el panel y no la cámara, y la pantalla se apaga sola según los ajustes del equipo.

Resultado esperado: se deja lista en un par de minutos, sin escribir ninguna contraseña en ella, y queda mostrando solo la cámara.

**No es parte de esto:** bloquear los botones del equipo. Una página web no puede hacerlo; lo hace la tablet ("Fijar aplicación" en Android, "Acceso guiado" en iPad). COREXA explica cómo (§6).

## 2. Cómo se usa

**En la tablet:** abrir `app.corexa.cl/tablet`, agregarla a la pantalla de inicio y abrir el ícono **"Ingreso"**. Sin activar muestra:

```
┌──────────────────────────────────────────┐
│          Activa esta tablet              │
│                                          │
│          ┌──────────────────┐            │
│          │      cámara      │            │
│          └──────────────────┘            │
│   Muestra aquí el QR de activación       │
│                                          │
│   o escribe el código   [ K7QM-4XNP ]    │
│                         [  Activar  ]    │
│                                          │
│   Se crea en COREXA → Asistencia →       │
│   Tablets y códigos.                     │
└──────────────────────────────────────────┘
```

**En el celular o el computador de quien administra:** Asistencia → Tablets y códigos → **"Activar una tablet"**, poner el nombre y pulsar "Crear código".

```
┌───────────────────────────────┐
│ Activar "Tablet entrada"      │
│        ▄▄▄▄▄ ▄ ▄▄▄▄▄          │
│        █ QR █▄█ QR █          │
│        ▀▀▀▀▀ ▀ ▀▀▀▀▀          │
│          K7QM-4XNP            │
│   Vence en 9:41               │
│ Muéstralo a la cámara de la   │
│ tablet, o escríbelo en ella.  │
│                    [ Cerrar ] │
└───────────────────────────────┘
```

Al leerlo, la tablet pasa sola a "Muestra tu código QR a la cámara" y la ventana del celular se cierra con el aviso "Tablet entrada quedó activada."

**"Usar este mismo equipo" sigue existiendo**, como segunda opción, para quien ya está con su sesión en el equipo que quedará en la puerta.

## 3. Alternativas

| | Cómo | Resultado |
|---|---|---|
| A | La tablet muestra un código y se escribe en el panel | Es lo que se le planteó al usuario al principio. Obliga a que cualquiera, sin identificarse, pueda crear códigos en la base, sin gimnasio asociado (excepción al §6.1), y a que la tablet pregunte cada pocos segundos si ya la aprobaron |
| **B** | **El panel crea el código y la tablet lo lee con su cámara, o se escribe** | **Recomendada.** El código nace con su gimnasio y su autor, no hay nada anónimo que guardar y casi siempre no se escribe nada: la tablet ya sabe leer QR |
| C | Un enlace de activación que se abre en la tablet | Hay que hacer llegar el enlace a la tablet (correo o WhatsApp en un equipo compartido), y en iPad no serviría para el ícono |

Para el ícono y la pantalla encendida hay un solo camino razonable: el manifiesto propio (el mismo que ya usa Mi carnet) y la función del navegador para no apagar la pantalla. Una aplicación aparte para la tablet sería mucho más trabajo para lo mismo.

## 4. Activar con un código

### 4.1 Datos

Tabla `activaciones_tablet`, con RLS como las demás: `gimnasio_id` (llave primaria), `nombre`, `codigo_hash` (único), `creado_por`, `creado_en`, `vence_en`, `usado_en`.

- **Un código por gimnasio.** Crear otro reemplaza al anterior, que deja de servir. No se acumulan filas ni hace falta purgarlas.
- Se guarda solo el hash del código, nunca el código.
- Sus llaves borran en cascada (las demás del esquema son `RESTRICT`): es un dato de 10 minutos y no debe impedir eliminar un gimnasio vacío ni una cuenta sin actividad. La aplicación sigue sin permiso de borrar.

Función `SECURITY DEFINER` `activacion_por_codigo(hash)`, igual que `dispositivo_por_token`: devuelve gimnasio, autor y nombre solo si el código no se usó ni venció y si el gimnasio y el autor siguen activos.

Migración nueva, que solo agrega. La versión anterior de la API funciona igual con ella.

### 4.2 El código

8 caracteres de un alfabeto de 31, sin los que se confunden (0/O, 1/I/L), generados con azar criptográfico. Se muestra como `K7QM-4XNP` y se acepta con o sin guion, en mayúsculas o minúsculas. Vence a los **10 minutos** y sirve **una vez**. El QR lleva `CXT1:` más el código; el del socio lleva `CXA1:`, así que uno nunca se toma por el otro.

### 4.3 Rutas

- `POST /v1/asistencia/dispositivos/codigo` con `{ nombre }`: exige `asistencia.dispositivos` (administrador y staff, como hoy). Devuelve el código y su vencimiento, solo esa vez.
- `POST /v1/asistencia/tablet/activar` con `{ codigo }`: pública, exige un `Origin` permitido. En una transacción marca el código como usado (solo si sigue vigente), crea el dispositivo, deja la auditoría y entrega la misma cookie de hoy.

Dos tablets con el mismo código a la vez: gana una; la otra recibe "Ese código no sirve o ya venció. Crea otro en Asistencia → Tablets y códigos." Es el mismo mensaje para un código inexistente, usado, vencido o de un gimnasio cerrado.

### 4.4 Seguridad

- **Adivinar un código:** hay unos 850 mil millones de combinaciones, 10 minutos y 10 intentos cada 15 minutos por conexión. Y lo que se gana es poco: una tablet activada solo muestra el nombre del gimnasio y registra ingresos de quien muestre un QR válido.
- **Que alguien fotografíe el QR de activación:** podría activar su propio equipo antes que la tablet. Se nota, porque la ventana avisa que se activó y la tablet no cambia; queda en la lista y se desactiva ahí.
- La auditoría anota quién creó el código, el nombre de la tablet y que fue con código. **El código no va en la auditoría, los registros ni las respuestas de error.**
- Una tablet ya activada ignora los QR de activación: nadie puede cambiarla de gimnasio mostrándole otro.
- Si un código es rechazado, la cámara no lo vuelve a enviar mientras siga viendo el mismo: si no, agotaría los 10 intentos en segundos.

## 5. Ícono "Ingreso" y pantalla completa

1. **Manifiesto propio** para `/tablet`, como el de Mi carnet: nombre "Ingreso", abre `/tablet` y pide pantalla completa. Usa el mismo ícono de COREXA. En Android se ocultan la barra de direcciones y la del sistema. En iPad no existe la pantalla completa para estos íconos: se oculta la barra de direcciones y queda la hora arriba.
2. **La pantalla no se apaga** mientras la página está a la vista. Si el equipo no lo permite (batería baja o un iPad antiguo), sigue todo igual que hoy, sin mostrar errores. De noche se apaga con el botón de encendido.
3. **La cámara vuelve sola.** Hoy se prende una vez, al abrir. Si el equipo la corta al apagar la pantalla, la página podría quedar en negro pidiendo un QR que no puede leer. Ahora se revisa al volver y, si se cortó, se prende de nuevo.
4. **Se actualiza sola.** A pantalla completa no hay botón para recargar, y hoy hay que recargar las tablets después de publicar. La página se recarga cuando lleva 12 horas o más abierta y son entre las 3 y las 5 de la mañana, o cuando se vuelve a encender la pantalla. Antes comprueba que hay conexión, y no lo hace si el navegador volvería a preguntar por el permiso de la cámara: quedaría esperando a alguien que lo acepte.

**En iPad el ícono no comparte la activación con Safari**, así que hay que activar abriendo el ícono. Por eso las instrucciones piden siempre primero el ícono y después el código, en cualquier equipo.

## 6. Cómo dejarla bloqueada

En "Tablets y códigos", un texto plegado **"Cómo dejar la tablet solo para ingresos"**:

- **Android:** ajustes → seguridad → "Fijar aplicación" (el nombre cambia según la marca), con la opción de pedir el PIN para salir. Abrir "Ingreso" y fijarlo.
- **iPad:** ajustes → accesibilidad → "Acceso guiado", con un código. Abrir "Ingreso" y pulsar tres veces el botón.
- En los dos: enchufada, con un PIN que solo sepa quien administra, y sin guardar contraseñas en el navegador.

Lo mismo, más detallado, en `README.md` → _Asistencia_.

## 7. Qué cambia para quien ya la usa

Las tablets activas siguen funcionando sin hacer nada. Después de publicar hay que recargarlas una última vez. Para tener la pantalla completa hay que agregar el ícono; en Android conserva la activación, y en iPad hay que activarla de nuevo desde el ícono y desactivar la anterior en la lista.

El texto de una tablet desactivada pasa a ser la pantalla del §2, con "Si eres socio, acércate a recepción."

## 8. Pruebas

- **Unitarias:** formato del código (guion, minúsculas, caracteres confundibles), que el QR del socio y el de activación no se confundan, y cuándo toca recargar.
- **Integración contra PostgreSQL real:** activa y registra un ingreso; código usado, vencido, reemplazado, de un autor desactivado y de un gimnasio cerrado; dos activaciones simultáneas dejan una sola tablet; el entrenador no puede crear códigos; el límite de intentos; aislamiento entre gimnasios y RLS sin contexto; el código no aparece en auditoría ni registros; eliminar un gimnasio vacío y una cuenta sin actividad que tengan un código pendiente.
- **E2E** en escritorio y celular: crear el código, activar en otro navegador escribiéndolo y con la cámara simulada, ver que la ventana se cierra y registrar un ingreso; un código rechazado no se reenvía; el manifiesto de `/tablet` abre `/tablet`.
- **A mano, porque no se puede simular:** una tablet Android y, si se consigue, un iPad: el ícono, la pantalla encendida, apagar y prender la pantalla, y fijar la aplicación. No se da por terminado sin la prueba en Android.

## 9. Por confirmar en equipos reales

- Que un iPad con versión 18.4 o posterior mantenga la pantalla encendida desde el ícono. En versiones anteriores no funcionaba y habría que ponerla en "Nunca" en sus ajustes.
- Si el iPad pregunta por la cámara cada vez que se abre el ícono.
- Qué hace Android si en esa tablet también está instalado el panel. Lo recomendado es no instalarlo ahí.

## 10. Publicación

Un solo PR, con la API y el panel juntos. Sin variables de entorno, sin permisos nuevos y sin cambios en los textos legales.

## 11. Precisiones de lo construido

- **Crear el código no se audita; activar sí,** con el autor del código, el nombre de la tablet y `conCodigo`. Los 10 intentos cada 15 minutos son por conexión: alguien probando códigos desde la misma red los comparte con la tablet.
- **La cuenta regresiva usa el reloj del equipo** (10 minutos desde que llega el código) y no la hora del servidor: con un reloj desajustado, la ventana podría nacer vencida. Al vencer dice "El código venció." y ofrece crear otro. Quien decide si sirve es siempre la base.
- **Cualquier tablet nueva cierra la ventana,** aunque se haya activado por la otra vía en ese mismo momento.
- **Un código que la cámara leyó y fue rechazado** (también por el límite de intentos) no se reenvía solo; escribirlo a mano sí lo intenta. Si falló la conexión, la cámara reintenta a los 4 segundos.
- **La cámara** se vuelve a prender al volver a la vista si se cortó, quedó silenciada o no se había podido usar. Si falló por algo pasajero, como estar ocupada, se reintenta cada 10 segundos sin que nadie la toque; sin permiso no se insiste. Hay siempre una sola lectura a la vez.
- **Sin cámara, el texto pasa a ser** "Permite el acceso en los ajustes del equipo y vuelve a esta pantalla.", porque a pantalla completa no hay cómo recargar.
- **La recarga** se revisa cada 10 minutos y al volver a la vista. Al encender la pantalla el Wi-Fi tarda en conectar: si por eso no se pudo, se recuerda y se intenta en la revisión siguiente, aunque sea de día, siempre que nadie esté marcando. Una tablet sin activar no se recarga sola.
- **Código:** `usePantallaEncendida`, `useRecarga` y `useCamara` en `apps/admin/src/components/tablet/`, con `al-volver.ts` en común.
- **Comprobado en un emulador de Android** (Chrome 157, 2026-12-29): el ícono abre a pantalla completa; con el apagado en 15 segundos la pantalla siguió encendida un minuto, y sin la página se apagó; la cámara vuelve tras apagar y encender la pantalla; la activación se conserva al cerrar la app; y con la aplicación fijada, Inicio, Atrás y Recientes no la sacan. El emulador no puede mostrarle un QR a la cámara: se activó escribiendo el código.
- **En Chrome para Android** hay que elegir "Instalar": "Crear acceso directo" abre con las barras del navegador. La primera vez a pantalla completa, Android muestra un aviso que hay que aceptar.
