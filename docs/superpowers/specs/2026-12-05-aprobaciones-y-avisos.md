# Aprobaciones del administrador y avisos al celular

Estado: **propuesta para aprobar** (2026-12-05). No hay nada implementado. Pedido del usuario el 2026-12-04/05 para Cosmos.

## Por qué

El rol **entrenador** hoy no puede hacer acciones delicadas (anular un pago, editar planes, autorizar un ingreso con deuda, eliminar datos de un socio). El dueño quiere que sí pueda **pedirlas**, y que ocurran solo si un administrador las aprueba. El caso más urgente es el ingreso: un socio con deuda espera en la puerta y el administrador, que usa iPhone, debe enterarse en segundos aunque tenga el teléfono bloqueado.

## Qué se pidió (textual)

- Planes, precios especiales, congelar y reactivar: crear o editar, "con aprobación del admin".
- Anular un pago: "con autorización de admin".
- Eliminar los datos de un socio: "con autorización de admin".
- Autorizar un ingreso: "solo con autorización del admin".
- Notificaciones para quienes aprueban.

## Objetivos

- El entrenador usa las mismas pantallas, pero el botón dice **"Pedir aprobación"**.
- Al aprobar, el sistema ejecuta la acción real con las mismas reglas y validaciones de hoy.
- Quien aprueba se entera al instante en el celular, sin que el aviso revele datos del socio.
- Todo queda auditado: quién pidió, quién aprobó o rechazó, y qué se hizo.

## No-objetivos

- El entrenador **no gana ningún permiso directo**. Sin cola, sigue recibiendo 403.
- Admin y staff siguen haciendo todo directamente, sin pasar por la cola.
- Sin aprobación automática, sin delegar la aprobación al entrenador, sin WhatsApp (queda para después).
- El rol **recepción** (celular, búsqueda y cobro) es un tema aparte; no entra aquí.
- Sin avisos push a los socios.

## Anti-objetivos (sería un fracaso aunque "funcione")

- Que una solicitud ejecute algo que hoy el sistema rechazaría (se revalida al aprobar).
- Que dos aprobadores ejecuten la misma solicitud.
- Que la notificación de la pantalla bloqueada muestre un nombre, un monto o un RUT.
- Que un envío push caído impida crear o resolver una solicitud.

## Enfoques considerados

| | Enfoque | Qué cuesta | Veredicto |
| --- | --- | --- | --- |
| **A** | **Cola genérica de solicitudes**: una tabla con el tipo, los datos exactos y el motivo; al aprobar el servidor ejecuta la acción. | Una tabla nueva, un ejecutor por tipo; todos los tipos futuros reutilizan lo mismo. | **Recomendado.** |
| B | Estados "pendiente" dentro de cada entidad (pago con anulación pendiente, plan con edición pendiente…). | Columnas y reglas repartidas en cada módulo; difícil de listar en una sola bandeja. | Descartado: se dispersa y multiplica los errores. |
| C | "Clave en el lugar": el administrador escribe su contraseña en el teléfono del entrenador. | Sin cola ni avisos. | Descartado: normaliza compartir contraseñas y no deja constancia de quién estaba presente. |

## Diseño (enfoque A)

### Solicitudes

Tabla `solicitudes_aprobacion`, con RLS por gimnasio: tipo, entidad afectada, datos exactos de la acción (validados con los **mismos** esquemas Zod de la ruta real), motivo del solicitante, solicitante, estado (`pendiente`, `aprobada`, `rechazada`, `vencida`, `no_aplicable`), quién resolvió y cuándo, motivo del rechazo, resultado y vencimiento.

- **Una sola pendiente** por tipo y entidad (la segunda recibe 409 "ya hay una pendiente").
- **Resolver es atómico**: se bloquea la fila y se cambia de `pendiente` a su estado final en la misma transacción que ejecuta la acción. Solo un aprobador puede ganar.
- **Se revalida al aprobar** con las reglas de hoy. Si el estado cambió (el pago ya no es el último, el socio ya pagó, el plan se borró), la solicitud queda `no_aplicable` con el motivo, sin efecto parcial.
- La acción se ejecuta con el aprobador como autor; la auditoría guarda también al solicitante.
- El aprobador ve un resumen de lo que se aplicaría **con los datos de ese momento** (no solo lo que vio el entrenador al pedir).

### Quién aprueba

Quien tenga hoy el permiso de la acción: **administrador y staff** (propuesta mía; la alternativa es solo el administrador). No se crean listas nuevas: aprueba "quien podría hacerlo directamente". El solicitante nunca aprueba lo propio.

### Permisos nuevos

- `solicitudes.crear`: entrenador.
- `solicitudes.resolver`: administrador y staff, más el permiso de la acción concreta al resolver.
- El entrenador ve solo **sus** solicitudes y el motivo de rechazo.

### Tipos y etapas

1. **Etapa 1 — base:** la cola, la bandeja "Solicitudes" con contador en el menú (consulta cada 30 s y al volver a la app), **anular pago** y **autorizar ingreso**. Vencimiento: **24 h**; el ingreso, **10 min** (después queda `vencida`).
2. **Etapa 2 — avisos al celular** (abajo). Va antes que el resto porque el ingreso depende de ella.
3. **Etapa 3:** crear y editar planes, precio especial (con motivo), congelar y reactivar.
4. **Etapa 4:** eliminar datos de un socio. El aprobador **vuelve a escribir el RUT**; la papelera de 7 días no cambia.

### Autorizar un ingreso

El entrenador pide autorizar el ingreso de un socio con deuda, sin plan o inactivo, con motivo. Al aprobar se registra el ingreso **en ese momento** (igual que la autorización manual de hoy). Sin "clave en el lugar" en esta versión.

## Avisos al celular

Cuatro capas, de la más simple a la más frágil:

1. **Contador en el panel** (etapa 1): funciona siempre que el panel esté abierto.
2. **Web Push** (etapa 2): llega con el teléfono bloqueado.
3. **Correo** (etapa 2): solo a quien **no tiene ningún aparato activado** y solo para solicitudes que no son de ingreso. Texto genérico.
4. WhatsApp: fuera de esta versión.

### Web Push en el iPhone del administrador

- Funciona en iPhone **solo con la app instalada en la pantalla de inicio** y **iOS 16.4 o superior**. El administrador ya la instaló en la capacitación del 2026-12-04 (el manifest actual es `display: standalone`); no debería hacer falta reinstalarla.
- Hoy el panel **no tiene service worker**. Se agrega `apps/admin/public/sw.js`, que solo maneja `push` y `notificationclick`; **no guarda datos en caché** (§14).
- El permiso se pide con un botón **"Activar avisos"** (el navegador lo exige tras un toque del usuario), una vez por aparato.
- Tabla `suscripciones_push` (usuario, gimnasio, endpoint, claves, aparato, estado). Se borra la suscripción al cerrar sesión, al desactivar al usuario y cuando el servicio de push responde 404 o 410.
- Claves VAPID: pública (`NEXT_PUBLIC_`) y privada (solo en la API, variable de entorno de Render), más un contacto `mailto:`.
- Dependencia nueva en la API: `web-push` (requiere tu aprobación por §2).
- **Texto fijo y genérico:** "COREXA Gym — Hay una solicitud por aprobar". Sin nombre, monto ni RUT. Tocar el aviso abre `/solicitudes`.
- El envío ocurre **después** de guardar la solicitud y nunca la bloquea; los fallos se registran.

### Limitación que corrijo respecto de lo que dije antes

En iPhone **cada push debe mostrar una notificación visible**; no se puede mandar uno "silencioso" para borrar los avisos de otros administradores cuando alguien resuelve la solicitud. Por eso, quien toque un aviso ya resuelto verá "Ya la resolvió <nombre>" en la bandeja. No hay forma fiable de retirarlos a distancia.

## Auditoría

Acciones nuevas: `solicitud.crear`, `solicitud.aprobar`, `solicitud.rechazar` (con motivo), `solicitud.vencer` y `solicitud.no_aplicable`. Las acciones que se ejecutan al aprobar conservan su registro de hoy más `solicitadoPor`.

## Pruebas

- Integración (PostgreSQL real): cada tipo se pide, se aprueba, se rechaza y vence; el entrenador sigue sin poder usar la ruta directa; dos aprobadores simultáneos (uno gana); un estado cambiado cierra la solicitud como `no_aplicable`; aislamiento entre gimnasios; RLS.
- Unitarias: el texto del aviso nunca contiene datos del socio.
- E2E: el entrenador pide, el administrador aprueba y el efecto se ve en la ficha.
- **No se puede probar en CI:** el push real a un iPhone. Se prueba a mano con el teléfono del administrador de Cosmos antes de depender de él; si falla, siguen el contador y el correo.

## Lo que queda a criterio de quien construya

Nombres de rutas y columnas, textos de pantalla, el formato exacto del resumen por tipo y los intervalos de consulta del contador.

## Decisiones que asumí (corrígelas si no calzan)

1. Aprueban **administrador y staff**.
2. El ingreso se autoriza **solo por la cola**, con vencimiento de 10 minutos.
3. El resto vence a las **24 horas**.
4. El correo es solo respaldo para quien no activó avisos.
5. Web Push va **desde la etapa 2**, no después.

## Pendiente de confirmar

- La versión de iOS del iPhone del administrador (Ajustes → General → Información): debe ser 16.4 o superior.
