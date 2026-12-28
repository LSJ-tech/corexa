# Detalles del borrado automático (diseño)

Aprobado por el usuario el 2026-12-28. Corrige los detalles menores que dejó anotados el
[borrado automático](2026-12-27-borrado-automatico-design.md). Una sola publicación, con una
migración que no modifica datos.

## 1. Datos que podían quedar

1. **Administrador reemplazado.** "Editar datos" anotaba en la bitácora el nombre y el correo
   anteriores. Ahora la bitácora del gimnasio guarda la cuenta (`adminId`) y nunca su correo. Si
   cambia el correo, solo dice que cambió (`cambioElCorreo`), y en ese momento se quitan de la
   bitácora el correo y el nombre anteriores de esa cuenta. Queda quién lo hizo y cuándo. La pantalla
   recuerda que, si es otra persona, conviene crearle su propio usuario: si no, lo que registró la
   anterior se ve a nombre de la nueva.
2. **Inscripción al cobro automático sin terminar.** En un gimnasio cerrado nadie la expira, así que
   su correo podía quedar para siempre. Se vacía a los 90 días de creada.
3. **Correo que pasó de una cuenta a otra.** Los registros nuevos se limpian por `adminId`. Los
   anteriores, que no lo tienen, siguen buscándose por correo, pero solo desde que existe la cuenta.
   Límite conocido: si una cuenta soltó un correo y otra del mismo gimnasio lo tomó después, en los
   registros anteriores a este cambio se puede quitar de más.
4. **Avisos de COREXA.** Haber recibido uno (`avisos_corexa`) impedía borrar la cuenta entera. Se
   borran junto con ella.

## 2. Textos y pantalla

5. **Los 90 días del correo del cobro** se dicen en el aviso de privacidad y en `corexa.cl/privacidad`.
   El aviso pasa a tener su propia versión (`VERSION_AVISO_PRIVACIDAD`): los términos no cambian y
   nadie tiene que volver a aceptarlos.
6. **Un gimnasio sin administrador** se puede corregir: `admin` pasa a ser opcional al editar.
7. **Los botones de Usuarios** no se parten en dos líneas en el celular.

## 3. Por dentro

8. **Cada cuenta se borra por separado** dentro de la pasada: si una falla, las demás se borran y
   queda en el registro cuántas fallaron y el código del error, nunca de quién.
9. **Dos operaciones que se bloquean entre sí** (`deadlock`) se reintentan. PostgreSQL deshace una
   entera, así que repetirla es seguro. Se aplica a las purgas, "Eliminar sus datos", eliminar un
   gimnasio y abrir o cerrar su acceso.
   Se descartó ordenar los bloqueos de todas las funciones: toca más código y no cubre un cruce futuro.
10. **Pruebas:** el arranque de los borrados en el servidor y en la tarea, y los dos casos
    simultáneos que se corrigieron sin prueba en `ed973bb`.
11. **Consultas simultáneas en una misma transacción** (`pg` avisa que dejará de permitirlas): se
    hacen de a una.
12. `ConfirmarEscribiendo` pasa a `components/ui`.

## 4. Lo que no se corrige

Volver la API a una versión anterior a `5422dbb` mostraría las cuentas eliminadas como si tuvieran
correo: ese código no las conoce. Se advierte en el README.
