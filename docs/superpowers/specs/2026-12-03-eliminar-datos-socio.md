# Eliminar los datos de un socio (Ley 21.719) — diseño corto

Fecha: 2026-12-03. Estado: **esperando aprobación del usuario**. Pedido por el usuario ("igual sería bueno poder hacerlo, por tema de la ley de protección de datos personales"); eligió anonimizar con papelera.

## Por qué

Un socio puede pedir que se eliminen sus datos. Hoy solo se puede desactivar, y la eliminación sería a mano en la base. El gimnasio (responsable) necesita hacerlo desde el panel; COREXA (encargado) debe permitirlo.

## Objetivos y no objetivos

- Objetivo: que el administrador elimine los datos personales de un socio desde su ficha, sin romper pagos, ingresos ni reportes.
- Objetivo: que un error se pueda deshacer durante 7 días, solo por los desarrolladores.
- No objetivo: borrar pagos ni ingresos (el gimnasio puede deber conservarlos por obligación contable y tributaria; lo revisa la esposa del usuario).
- No objetivo: pantalla de papelera para el administrador (a propósito: si pudiera ver y restaurar, sería una forma de no eliminar).
- No objetivo: eliminar gimnasios con socios.
- Anti-objetivo: que el dato siga visible o utilizable en algún punto mientras está en la papelera.

## Enfoques considerados

1. **Borrado en cascada**: rompe pagos y reportes y puede dejar al gimnasio en falta. Descartado.
2. **Marcar `eliminado_en` y ocultar** (borrado lógico): cada consulta del sistema tendría que acordarse de filtrar; un olvido filtra datos de alguien que pidió su eliminación. Descartado.
3. **Anonimizar de inmediato y guardar los datos reales aparte por 7 días** (elegido por el usuario, con la papelera): ninguna consulta puede filtrarlos porque en `socios` ya no están.

## Diseño

**Regla de elección (la hace la base, dentro de una sola función):**
- Si el socio **no tiene pagos ni ingresos**: se borra de verdad (junto con sus membresías y avisos) y sus datos pasan a la papelera.
- Si **tiene historial**: la fila queda como "Socio eliminado" y los datos personales pasan a la papelera.

**Qué se anonimiza en `socios`:** RUT (se reemplaza por un valor único `ELIM-…` que respeta el formato de la columna), nombre ("Socio"), apellido ("eliminado"), teléfono, correo, fecha de nacimiento, fecha de ingreso, sexo, consentimientos (con sus fechas), y el código del QR (se regenera, así que el QR impreso deja de servir). El socio queda inactivo, sin avisos y sin poder ingresar.

**Texto libre que puede tener datos personales** y se limpia al eliminar: `pagos.referencia`, motivos de membresía (precio especial, congelamiento), motivo de anulación de ingresos y pagos, `recordatorios.error` y el detalle de errores de importaciones que mencione a ese socio (por RUT). Se revisa campo por campo al implementar.

**Papelera (`socios_papelera`):** tabla nueva con RLS, con los datos reales, la fecha de eliminación y la de purga (7 días). La aplicación solo puede insertar; no puede leerla ni borrarla. La purga y la restauración son funciones `SECURITY DEFINER` (como el resto del proyecto):
- `eliminar_datos_socio(socio, motivo)`: la llama el administrador desde la API.
- `purgar_papelera_socios()`: la ejecuta la tarea programada; borra lo vencido.
- `restaurar_socio(papelera_id)`: la ejecutamos los desarrolladores con el rol de migraciones, con un procedimiento en el README. Vuelve los datos; el QR se genera de nuevo.

**API y panel:**
- `POST /v1/socios/:id/eliminar-datos`, solo administrador (el superadmin con acceso de soporte también, auditado). Pide el RUT del socio escrito como confirmación.
- La ficha muestra el botón "Eliminar datos del socio" con una advertencia que explica qué pasa con los pagos y que se puede deshacer solo si se avisa pronto (el administrador debe escribirnos dentro de 7 días).
- En las listas de pagos e ingresos el socio aparece como "Socio eliminado". No se listan socios eliminados.

**Auditoría:** `socio.datos_eliminados` con el id del socio, el tipo (borrado o anonimizado) y quién lo hizo; sin datos personales. También se audita la purga (cantidad) y la restauración.

**Tarea programada:** la purga se agrega al Cron Job existente de recordatorios (`jobs/recordatorios.ts`), una vez al día, sin depender de la ventana horaria de envíos.

**Textos legales:** el aviso de privacidad y los términos deben decir que, tras una eliminación, los datos se guardan hasta 7 días solo para deshacer errores y que se conservan sin identidad los registros de pago. Cambiar los textos exige subir `VERSION_TERMINOS` (obliga a aceptar de nuevo); lo decide el usuario, junto con la revisión de su esposa.

## Riesgos aceptados y a revisar

- Los respaldos de Render pueden contener el dato después de eliminarlo. Es normal y lo cubre la política de retención; hay que confirmar los plazos de respaldo y mencionarlo en el aviso de privacidad.
- Si el administrador avisa después de 7 días, no hay vuelta atrás.
- El plazo de 7 días y la conservación de pagos son propuestas mías, pendientes de la revisión legal.

## Qué decide el implementador

Nombres de funciones y columnas, el formato exacto del RUT de reemplazo, el texto de las advertencias y la lista final de campos de texto libre.

## Pruebas previstas

Integración contra PostgreSQL real: aislamiento entre gimnasios (el administrador del A no elimina socios del B), un socio sin historial se borra del todo, uno con historial queda anonimizado y sus pagos e ingresos siguen en los reportes, la papelera no es legible por la aplicación, la purga borra solo lo vencido, la restauración devuelve los datos, y el RUT liberado permite volver a inscribir a la misma persona. Un E2E del flujo desde la ficha.

## Resuelto al construir

- **La auditoría también guardaba datos personales** (`socio.crear` guarda RUT y nombre; `socio.editar`, antes y después). La función los reemplaza por `{"redactado": true}` sin borrar la fila, y lo mismo para las filas de membresías, pagos e ingresos que traen texto libre (`motivo` o `referencia`). La restauración los devuelve.
- **Membresías:** al anonimizar, las vigentes pasan a `terminada` (el estado anterior se guarda para restaurar). Así no se puede registrar un pago, congelar ni cambiar el plan, y no cuentan en lo por cobrar. Los avisos pendientes o fallidos quedan `omitido` ("socio eliminado").
- **Tabla de la papelera** modelada en `schema.prisma` (sin deriva) y con una política que niega todo además de no tener permisos, porque la estructura de seguridad exige políticas en toda tabla con `gimnasio_id`.
- **Purga doble:** la tarea de recordatorios y un temporizador del servidor (al arrancar y cada hora; la papelera vence a los 7 días menos 1 hora para que el plazo prometido nunca se pase), porque el Cron Job de recordatorios aún no está encendido.
- **Límite conocido:** el RUT dentro del detalle de errores de una importación solo se reemplaza si está escrito en su forma normalizada (`12345678-5`).
- **Sin probar:** el acceso de soporte eliminando datos (usa el mismo rol y la misma ruta) y la restauración en producción.
