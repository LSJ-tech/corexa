# RUT pendiente en la importación de socios

Fecha: 2026-12-06. Estado: diseño, a la espera de aprobación.

## Para qué

Un gimnasio que llega a Corexa trae su lista de socios en un Excel, y muchas veces esa lista **no tiene
RUT** (Gimnasio Cosmos: 327 socios, ninguno con RUT). Hoy Corexa exige el RUT en la importación, así que
esos socios no pueden entrar hasta tener los 327 RUT. El gimnasio quiere cargar la lista ya y completar
los RUT con calma, desde el panel, a medida que los vaya consiguiendo.

La solución es una **marca "RUT pendiente"**: el socio se crea con un RUT provisorio que pone la base de
datos, el panel lo muestra como "RUT pendiente", y el gimnasio lo reemplaza por el real cuando lo tenga.

## Objetivos

- Importar un Excel donde la columna RUT puede ir vacía; esos socios se crean con RUT pendiente.
- Que el gimnasio vea cuáles faltan, los filtre y complete el RUT uno a uno sin salir de la lista.
- Que subir dos veces el mismo archivo no duplique socios sin RUT.
- Que el RUT provisorio **nunca** se vea en el panel ni salga en una exportación.
- Cero riesgo para los gimnasios que ya están en producción: el cambio es aditivo.

## No objetivos

- **"Nuevo socio" sigue exigiendo RUT.** Lo sin RUT existe solo por la importación (decisión del dueño).
- No se permite `NULL` en `socios.rut` (se descartó: obliga a revisar cada consumidor del RUT).
- No se completa el RUT por una segunda importación que cruce nombre y teléfono (posible mejora futura).
- No cambia el cartel de ingreso: el socio con RUT pendiente no puede marcar por RUT; sí por su QR.
- No es la Etapa 4 (eliminar datos con aprobación). Hay que dejarla compatible, nada más.

## Antipropósitos

- Que un socio quede sin RUT por un descuido sin que nadie lo note: la vista previa debe decir cuántos
  quedarán pendientes antes de confirmar.
- Que el RUT provisorio choque con el de una persona real, o se confunda con el de un socio eliminado.
- Que se pueda volver a "pendiente" un socio que ya tiene su RUT real.

## Enfoques considerados

- **A. Columna `rut_pendiente` y RUT provisorio generado por la base (elegido).** Marca explícita:
  se puede filtrar, contar y mostrar sin adivinar.
- B. Deducir lo pendiente de la forma del RUT (sin columna). Se confunde con el RUT de reemplazo de los
  socios eliminados y esconde la regla en el código. Descartado.
- C. `socios.rut` nullable. Obliga a tocar lista, cartel, exportaciones, eliminación y auditoría.
  Descartado: demasiado riesgo para algo transitorio.

## Diseño

### Base de datos (migración aditiva)

- Columna `socios.rut_pendiente boolean NOT NULL DEFAULT false`, con permiso de `UPDATE` para el rol de
  la aplicación (los permisos de la tabla son por columna).
- RUT provisorio: **8 dígitos que empiezan con 8, un guion y un dígito verificador incorrecto a
  propósito**, de una secuencia propia (`socios_rut_pendiente_seq`). Cumple el formato que ya exige
  `socios_rut_check`, no puede coincidir con el RUT válido de ninguna persona y es distinto del RUT de
  reemplazo de los socios eliminados (que empieza con 9).
- `CHECK`: si `rut_pendiente` es verdadero, el RUT tiene esa forma.
- Una función que entrega N RUT provisorios (el rol de la aplicación puede ejecutarla; nadie más escribe
  la secuencia). La importación pide los que necesita y los asigna a sus filas.
- **Eliminación y restauración de datos** (`eliminar_datos_socio`, su restauración desde la papelera y la
  versión de la migración `solicitudes_en_eliminacion_de_datos`): copian las columnas del socio, así que
  hay que llevar `rut_pendiente` en los dos sentidos. Un socio anonimizado queda con `rut_pendiente`
  falso (ya tiene su RUT de reemplazo); al restaurarlo vuelve exactamente como estaba.

### API y esquemas compartidos

- **Importación.** La columna RUT sigue en la plantilla, pero la celda puede ir vacía. Un RUT escrito se
  valida igual que hoy; vacío significa "pendiente". Los datos de una fila revisada llevan `rut: null`
  para esos casos. Las demás reglas no cambian.
- **Repetidos sin RUT.** Una fila sin RUT se compara por nombre + apellido + teléfono (sin mayúsculas ni
  tildes ni espacios repetidos). Si coincide con un socio que ya existe (con RUT o sin él), la fila queda
  `existente` y se omite sin modificar. Si coincide con otra fila del mismo archivo, ambas quedan en
  error "repetida", igual que el RUT repetido hoy.
- **Fila con RUT que coincide con un socio pendiente** (mismo nombre, apellido y teléfono). Es lo que pasa
  si el gimnasio completa los RUT en su Excel y lo vuelve a subir, y crearía un segundo socio para la
  misma persona (sin forma de fusionarlos después). *Mi decisión:* la fila queda en **error** con el
  aviso "Ya existe este socio con RUT pendiente. Completa su RUT en el panel (Socios, Sin RUT)." Lo mismo
  si dentro del mismo archivo una persona aparece una vez con RUT y otra sin RUT: las dos quedan en error
  "repetida". Dos filas que traen RUT distinto y comparten nombre y teléfono no se tocan (conducta de hoy).
  Costo si está mal: el gimnasio debe completar esos RUT a mano en el panel en vez de resubir el archivo.
- **Creación.** `crearSocios` pide a la base los RUT provisorios, los pone en las filas sin RUT y marca
  `rutPendiente`. Las membresías se siguen uniendo por RUT. La auditoría sigue guardando solo ids.
- **El RUT provisorio no sale de la base.** Las respuestas de la API (lista, ficha, búsqueda,
  exportaciones) entregan `rut: null` y `rutPendiente: true` para esos socios. Las exportaciones dejan la
  celda del RUT en blanco. El tipo de `rut` pasa a `string | null` y el compilador marca cada uso.
- **Completar el RUT.** Una ruta propia (`PUT /socios/:id/rut`, permiso de editar socios) recibe un RUT
  válido, lo guarda, apaga `rutPendiente` y audita el cambio. Si el socio no estaba pendiente, responde
  conflicto (no se puede cambiar el RUT por aquí). Si el RUT ya lo tiene otro socio, responde
  "Ya existe un socio con ese RUT en este gimnasio.".
- **Editar un socio pendiente.** El resto de sus datos se edita sin pedir el RUT; la edición normal no
  toca el RUT de un socio pendiente ni lo deja vacío en uno que ya lo tiene.
- **Filtro.** La lista admite `rutPendiente=si`.
- **Eliminar datos de un socio pendiente.** Hoy se confirma escribiendo su RUT, que aquí no se puede
  escribir. Para estos socios se confirma escribiendo su nombre y apellido completos (misma idea: evitar
  eliminar por error). *Mi decisión; el dueño puede cambiarla.*

### Panel

- **Importar.** El texto dice que el RUT es opcional. La vista previa cuenta cuántos socios quedarán con
  RUT pendiente y los muestra con la etiqueta "RUT pendiente"; no impide confirmar.
- **Lista de socios.** En lugar del RUT, la etiqueta "RUT pendiente" y un botón "Completar RUT" que abre
  un diálogo con un solo campo. Filtro "Sin RUT" y un aviso arriba con la cantidad.
- **Ficha y edición.** Aviso "Falta el RUT de este socio" con el mismo botón. El formulario de edición
  no muestra el campo RUT mientras está pendiente.
- **Alta ("Nuevo socio").** Sin cambios.

## Pruebas que importan

- Importar con y sin RUT mezclados; subir el mismo archivo dos veces; repetidos dentro del archivo.
- El RUT provisorio no aparece en lista, ficha, búsqueda ni exportaciones.
- Completar el RUT: válido, repetido, ya completo, de otro gimnasio (RLS).
- Eliminar y restaurar un socio pendiente (conserva la marca; el anonimizado no queda pendiente).
- Un E2E: importar sin RUT, ver la etiqueta, completar el RUT y que desaparezca.
- `db:drift` limpio y migración aplicada sobre una base con socios existentes.

## Producción

`main` es producción (Gimnasio Cosmos ya está). La migración solo agrega una columna con valor por
defecto, una secuencia y funciones, y reemplaza las dos funciones de eliminación/restauración. Se despliega
primero y recién después Cosmos sube su archivo.

## Lo que queda a criterio de quien construya

Nombre exacto de la secuencia y de la función, forma del diálogo "Completar RUT", textos del panel,
orden de las tareas y cómo repartir la comparación de repetidos entre SQL y TypeScript.
