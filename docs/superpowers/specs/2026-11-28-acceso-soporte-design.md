# Acceso de soporte del superadmin a un gimnasio — diseño

Fecha: 2026-11-28. Pedido del usuario: los gimnasios le piden que cargue sus datos. El superadmin
debe poder entrar a cada gimnasio con todo lo que hace su administrador (decidido por el usuario).
CLAUDE.md §6.8: explícito, autorizado y auditado; nunca una excepción invisible.

## Alternativas

| | Cómo | Resultado |
|---|---|---|
| A | La misma identidad del superadmin actúa dentro del gimnasio | Descartada: sus filas no son visibles para el gimnasio (RLS), así que el historial de pagos y los reportes fallarían al mostrar quién registró; exige cambiar el núcleo de sesión y permisos |
| **B** | **Un usuario de soporte por gimnasio**, ligado al superadmin | **Elegida**: es una sesión normal de administrador, sin cambiar permisos ni RLS, y todo queda a un nombre visible |

## Cómo funciona

- En **Gimnasios**, cada fila tiene el botón **"Entrar"** con una confirmación.
- `POST /v1/auth/soporte/:id` (solo superadmin) crea, la primera vez, el usuario de soporte del
  gimnasio y abre una sesión para él. Reemplaza la sesión del superadmin en ese navegador.
- El panel muestra una franja fija: **"Estás en {gimnasio} como soporte · Salir"**.
- **"Salir"** cierra la sesión y vuelve al inicio; para seguir como superadmin hay que ingresar otra
  vez. (No hay camino de regreso automático: una sesión de soporte robada no puede convertirse en
  superadmin.)
- La sesión de soporte **dura como máximo 8 horas**, aunque se esté usando.
- Un gimnasio desactivado no permite entrar.

## El usuario de soporte

- `usuarios.soporte_de uuid` (nulo en los usuarios normales; referencia al superadmin). `CHECK`:
  si no es nulo, el rol es `admin` y tiene gimnasio. Solo se puede insertar con contexto de
  superadmin (se exige en la base).
- Nombre "Soporte COREXA"; correo interno no enrutable (`...@soporte.invalid`); contraseña
  aleatoria que nadie conoce. No puede iniciar sesión ni recuperar contraseña
  (`recuperacion_crear_token` lo ignora).
- **El dueño lo ve** en Usuarios, como "Soporte COREXA", sin poder editarlo. Así el acceso no es
  invisible.
- No cuenta como "el administrador" al editar el gimnasio ni recibe correos.

## Auditoría

- `gimnasio.entrar_soporte`: usuario = superadmin, gimnasio, id del usuario de soporte.
- Todo lo que se haga dentro queda con el usuario de soporte, que apunta al superadmin
  (`soporte_de`). En historiales aparece "Soporte COREXA".
- El cierre queda en la sesión (revocada por `logout`).

## Pruebas

Solo el superadmin entra; admin y staff reciben 403. Dentro, ve y modifica solo ese gimnasio. El
historial de pagos registrado por soporte se ve desde la cuenta del dueño. El usuario de soporte no
puede iniciar sesión ni pedir recuperación. Editar el gimnasio sigue editando al dueño. Vencidas
las 8 horas, la sesión no se renueva. Eliminar un gimnasio vacío al que se entró funciona. E2E:
entrar, crear un plan, salir.

## Fuera de esto

- Elegir permisos de soporte más acotados, avisar al dueño por correo de cada acceso y exigir
  segundo factor al superadmin (recomendado como mejora siguiente: hoy su contraseña abre todos los
  gimnasios).
- Dejar escrito en el acuerdo con cada gimnasio que se accede a sus datos para dar soporte (Ley
  21.719); es tarea del usuario.
