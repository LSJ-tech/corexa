# Eliminar planes (diseño corto)

Fecha: 2026-12-09 (implementado en la rama `eliminar-planes`). Pedido por el usuario al revisar los 15 planes de Gimnasio Cosmos
("permitir que se puedan eliminar planes"). Diseño aprobado en la conversación el mismo día.

## Para qué

Cosmos tiene 15 planes y varios sobran (duplicados, promociones, convenios con distinto nombre).
Hoy solo se pueden desactivar, y los desactivados siguen ocupando tarjetas en Planes. Se quiere
poder quitar los que ya no sirven y que la pantalla quede ordenada.

## Regla

- **Se puede eliminar un plan solo si nunca tuvo una membresía** (en ningún estado, tampoco
  terminada). Cada membresía está ligada a pagos e historial del socio; borrar el plan lo rompería.
- Si el plan tiene alguna membresía: 409 "tiene historial; desactívalo". Para borrar uno en uso,
  primero se pasa a sus socios a otro plan con "Cambiar plan" (la membresía conserva su `plan_id`
  actualizado, así que el plan viejo queda sin membresías).
- **Quién:** admin y staff (`planes.gestionar`). El entrenador no (tampoco puede activar/desactivar).
- **Cómo se ve:** botón "Eliminar" en la edición del plan, con confirmación; no se puede deshacer.
  Queda en auditoría (`plan.eliminar`).
- **Planes desactivados:** pasan a una sección plegable "Desactivados (n)" al final de Planes,
  para que los que tienen historial no llenen la pantalla.

## Enfoques considerados

1. **Función SQL `eliminar_plan_sin_membresias()` (elegido).** Misma técnica que
   `eliminar_usuario_sin_actividad()`: la aplicación sigue sin permiso de DELETE; la función es el
   único borrado, solo dentro del gimnasio del contexto, y la llave RESTRICT de `membresias`
   decide si hubo uso. No hay lista de tablas que se pueda quedar atrás.
2. Dar DELETE sobre `planes` a la aplicación: rompe la regla "nunca DELETE en tablas de negocio".
3. Borrado lógico (columna `eliminado_en`): no quita nada de verdad y obliga a filtrar en cada consulta.

## Fuera de alcance

- Borrar planes con historial.
- Que el entrenador pida eliminar un plan por la bandeja de solicitudes.
- Cambios a las membresías o pagos existentes.

## Para el constructor

- Migración nueva con la función (SECURITY DEFINER, `search_path` fijo, `REVOKE ALL ... FROM PUBLIC`,
  `GRANT EXECUTE ... TO corexa_aplicacion`); resultados `eliminado | no_existe | con_historial`.
- Ruta `DELETE /v1/planes/:id` con `requierePermiso('planes.gestionar')`, auditoría y errores en
  español; actualizar el comentario de `rutas.ts` ("Un plan nunca se borra").
- Revisar si `solicitudes` guarda ids de plan en `datos` (una solicitud pendiente sobre un plan
  eliminado debe cerrarse como "no aplicable", como ya pasa con un plan cambiado).
- Panel: botón y diálogo de confirmación, sección plegable de desactivados, `membresiasVigentes`
  no basta para decidir (el botón puede mostrarse siempre y el servidor responde 409).
- Pruebas: unitaria/integración de la función (sin membresías, con membresía terminada, otro
  gimnasio, plan inexistente), ruta (permisos y 409) y E2E del panel. Las de integración necesitan
  el consentimiento de Prisma del usuario para resetear `corexa_test`.
- Es producción (`main` llega a los clientes): rama aparte, PR con CI y SonarCloud en verde, y la
  migración se aplica con el deploy (API primero, luego panel).
