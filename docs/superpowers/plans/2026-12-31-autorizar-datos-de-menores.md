# El adulto autoriza los datos de un menor: plan de implementación (paso 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** cuando un menor de 18 envía sus datos por "Actualiza tus datos", le llega un correo a su mamá, papá o tutor, y recepción no puede usar esos datos hasta que responda.

**Architecture:** cada petición es una fila de `autorizaciones` ligada al envío. Al aprobar, la fila pasa del envío al socio y queda como constancia. Es la misma tabla y la misma página `/firmar/<código>` que después usará la inscripción de menores con plan y pago.

**Spec:** `docs/superpowers/specs/2026-12-31-autorizacion-datos-de-menores-design.md` §4. Reemplaza la tarea 6 del plan de menores del 2026-12-30.

**Rama:** `autorizar-datos-de-menores`.

## Decisiones de este plan

1. **El correo no lleva nada escrito por quien llenó el formulario**: ni el nombre del menor ni el del adulto. Solo el gimnasio. Así el formulario público no sirve para mandarle un texto a cualquiera.
2. **Límites de correos, en memoria:** 5 al día por correo de destino y 100 al día por gimnasio, además de los 5 envíos por hora y RUT que ya existen. Al pasarlos **el envío se guarda igual** y recepción ve que el correo no salió. El formulario responde lo mismo, así que no revela nada.
3. **El correo del adulto queda como correo de la ficha** al aprobar, con los permisos que él marcó. Así los avisos le llegan a él sin tocar los avisos. El celular sigue siendo el que escribió el menor.
4. **Los permisos valen desde la respuesta del adulto**, no desde el envío.
5. **Si dice que no**, recepción lo ve y solo puede descartar. "Autorizó en recepción" sirve mientras está pendiente, vencida o bloqueada, no después de un no.
6. **Envíos de menores anteriores a esta versión** (con la casilla marcada) no tienen fila: se aprueban como hasta ahora.
7. **Quien cumple 18 mientras espera** deja de necesitar la autorización.
8. La ficha muestra "Datos autorizados por Ana Ejemplo (mamá) el 31-12-2026": sin eso, la constancia no se podría ver.
9. **La casilla de avisos por correo es obligatoria en el enlace**, con el mismo mensaje del formulario de hoy (decisión del usuario del 2026-12-28), y opcional en "Autorizó en recepción", que es la salida para quien no los quiere.
10. **El correo del menor también se guarda** (pedido por el usuario el 2026-12-31), en `autorizaciones.menor_correo` y opcional: no todos tienen. El adulto lo ve antes de autorizar y se borra al eliminar los datos del socio. No se usa para enviar nada: los avisos van al adulto, y la lista de rescate escribe por WhatsApp al celular de la ficha. No puede ser igual al del adulto.
11. **Sin interruptor nuevo:** vale con "Actualiza tus datos" encendida.

## Global Constraints

- Menor: `esMenorDeEdad(fechaNacimiento, hoyEnChile())` de `packages/shared/src/menores.ts`.
- El enlace dura 7 días y admite una respuesta. Uno nuevo anula el anterior. Al quinto RUT equivocado se bloquea.
- Un código que no existe, vencido, respondido, bloqueado, de un gimnasio inactivo o con la función apagada: la misma respuesta, `{ tipo: 'no_disponible' }`.
- Antes de comprobar el RUT no se muestra nada del menor.
- El adulto es quien dice ser el parentesco: COREXA guarda lo que declaró.
- La auditoría lleva ids, vía y resultado. Nunca nombre, RUT, correo ni teléfono. Los registros del servidor tampoco.
- Ninguna ruta pública consulta la tabla de socios.
- Todo texto de una persona sale escapado en el correo.
- Repositorio público: solo datos ficticios. Correos de ejemplo en `example.com`.
- Textos en español simple y tuteo. `CLAUDE.md` del repositorio manda en estilo.

**Textos exactos**

| Dónde | Texto |
| --- | --- |
| Formulario, aviso al ver la fecha | Tienes menos de 18 años: un adulto debe autorizar que el gimnasio guarde tus datos. |
| Campos del formulario | Nombre de tu mamá, papá o tutor · ¿Quién es? (Mamá, Papá, Tutor o tutora) · Su correo |
| Ayuda de "Su correo" | Le enviaremos un enlace para que autorice. |
| Respuesta del formulario | Listo. Le enviaremos un correo a tu mamá, papá o tutor para que autorice. |
| Asunto del correo | Autoriza los datos de una persona menor de edad en Gimnasio Ejemplo |
| Cuerpo del correo | Una persona menor de 18 años quiere registrar sus datos en Gimnasio Ejemplo y te indicó como su mamá, papá o tutor. Revisa los datos y dinos si lo autorizas. · El enlace vence en 7 días. Si no conoces a esta persona, ignora este correo. |
| Botón del correo | Revisar y responder |
| Página, antes del RUT | Una persona menor de edad quiere registrar sus datos en Gimnasio Ejemplo y necesita que la autorices. Para continuar, escribe su RUT. |
| RUT equivocado | Ese RUT no coincide. Revísalo e intenta de nuevo. |
| No disponible | Este enlace ya no está disponible. Pide uno nuevo en recepción. |
| Página, título | Juan quiere registrar sus datos en Gimnasio Ejemplo |
| Campos de la página | Tu nombre completo · Tu RUT · ¿Qué eres de Juan? |
| Casillas de la página | Acepto recibir por correo los avisos de su plan y sus pagos · Acepto que Gimnasio Ejemplo escriba por WhatsApp a su celular sobre su plan y sus pagos, y si deja de venir (opcional) · Tengo 18 años o más y puedo autorizar el uso de sus datos |
| Botones | Autorizar · No autorizo |
| Después de autorizar | Listo, autorizaste los datos de Juan. Te enviamos una copia a tu correo. |
| Después de no autorizar | Listo. Le avisamos al gimnasio que no lo autorizas. |
| Lista de recepción, pendiente | Esperando a Ana Ejemplo |
| Detalle, pendiente | Falta que Ana Ejemplo (mamá) autorice. Le escribimos a ana@example.com el 31-12-2026. |
| Detalle, correo que no salió | No pudimos enviarle el correo a Ana Ejemplo. Envíalo de nuevo. |
| Detalle, vencida | El enlace venció sin respuesta. Envía otro. |
| Detalle, bloqueada | El enlace se bloqueó por 5 RUT equivocados. Envía otro. |
| Detalle, rechazada | Ana Ejemplo no autorizó estos datos el 31-12-2026. Descártalos. |
| Detalle, aceptada | Autorizado por Ana Ejemplo (mamá) el 31-12-2026 |
| Error 409 al aprobar o crear | Falta que su mamá, papá o tutor autorice estos datos. |
| Botones de recepción | Enviar de nuevo · Autorizó en recepción |

**Texto de la autorización**, versión `2026-12-31` (aprobado por el usuario ese día):

> Autorizo a que [gimnasio] guarde y use los datos de [menor] que aparecen en esta página para administrar su membresía, como explica su aviso de privacidad.
>
> El gimnasio guardará mi nombre, mi RUT, mi correo y la fecha para dejar constancia de esta autorización. Puedo retirarla cuando quiera en recepción.

## Review Focus

1. **El menor reenvía mientras el adulto tiene la página abierta:** la respuesta al enlace viejo no vale para los datos nuevos (Task 1).
2. **Aprobar y responder a la vez:** nunca queda un socio con datos sin autorizar (Task 1).
3. **Cinco RUT equivocados a la vez** se cuentan todos, aunque la respuesta sea un error (Task 1).
4. **Mellizos con el mismo adulto:** dos enlaces que no se mezclan (Task 1).
5. **Eliminar y restaurar a un socio con autorización:** la constancia se conserva 5 años y la restauración la devuelve (Task 1).
6. **Corregir la fecha y reenviar como mayor:** la petición desaparece y el enlace deja de servir (Task 1).

---

### Task 1: Base, reglas y API

**Files:** Create `packages/shared/src/esquemas/autorizaciones.ts` y su prueba, `apps/api/prisma/migrations/20270107000000_autorizar_datos_de_menores/migration.sql`, `apps/api/src/modules/autorizaciones/{rutas-publicas,responder,pedir,correos,limites}.ts`, `apps/api/tests/integracion/gestion/{autorizaciones,firmar}.test.ts`, `apps/api/tests/integracion/seguridad/autorizaciones-aislamiento.test.ts`. Modify `packages/shared/src/{index,menores,auditoria}.ts`, `packages/shared/src/esquemas/{datos-socio,gestion}.ts`, `apps/api/prisma/schema.prisma`, `apps/api/src/{app,lib/db/sin-contexto}.ts`, `apps/api/src/modules/datos-socio/{rutas-publicas,rutas,revision,tomar-envio}.ts`, `apps/api/src/modules/socios/{rutas,detalle}.ts`, `apps/api/src/modules/purgas/purgar.ts` y sus pruebas.

**Base.** Tabla `autorizaciones`: `id`; `gimnasio_id`; `envio_id NULL` (llave compuesta con `gimnasio_id`, `ON DELETE CASCADE`, única); `socio_id NULL` (llave compuesta, `RESTRICT`); `codigo CHAR(22)` único con `generar_codigo_acceso()`; `adulto_nombre VARCHAR(160)`, `adulto_correo VARCHAR(254)`, `adulto_rut VARCHAR(12) NULL`, `relacion` (`mama`, `papa`, `tutor`); `estado` (`pendiente`, `aceptada`, `rechazada`); `via NULL` (`enlace`, `recepcion`); `registrada_por NULL` (usuario, solo y siempre con `recepcion`); `version_texto NULL`, `texto TEXT NULL`; `rut_equivocados SMALLINT` de 0 a 5; `expira_en`, `correo_enviado_en NULL`, `respondida_en NULL`, `conservar_hasta NULL`, `creado_en`.
- Exactamente uno de `envio_id` y `socio_id`. Con `socio_id`, tiene que estar `aceptada`. `aceptada` exige RUT, vía, texto, versión y fecha.
- RLS: leer e insertar en su gimnasio; actualizar y borrar solo mientras `socio_id` es nulo. `UPDATE` por columnas, nunca `id`, `gimnasio_id` ni `creado_en`. Así la constancia no se cambia ni se borra desde la aplicación.
- `autorizacion_por_codigo(text)`, `SECURITY DEFINER`: id, gimnasio y nombre del gimnasio, solo si está pendiente, sin vencer, con menos de 5 RUT equivocados, gimnasio activo y `actualizar_datos` encendido.
- `eliminar_datos_socio`, desde la versión vigente (`20270106000000`; confirmar que ninguna posterior la cambie): las autorizaciones del socio cuentan como historial y quedan con `conservar_hasta = now() + 5 años`. `restaurar_socio`, desde su versión vigente, lo devuelve a nulo.
- `purgar_autorizaciones()` borra las cumplidas, con huella `autorizacion.purgar`, y se suma a `PURGAS`.
- `GRANT` de `envios_datos` ya cubre `email` y los permisos.

**Reglas.** En `menores.ts`: `RELACIONES`, `TEXTO_RELACION`, `DIAS_ENLACE_AUTORIZACION = 7`, `MAXIMO_RUT_EQUIVOCADOS = 5`, `VERSION_AUTORIZACION_DATOS`, `textoAutorizacionDatos({ menor, gimnasio }): string[]`. Los mensajes exactos de la tabla que usan API y panel van como constantes en shared.

**Formulario (`esquemaEnviarDatos`).** Un menor manda `adulto: { nombre, relacion, correo }` y no manda correo ni permisos; un mayor, igual que hoy. Se sigue mostrando todo lo que falta de una vez. A un menor se le ignoran correo y permisos propios; a un mayor, el adulto. Desaparecen `confirmaEdad` y `MENSAJE_MENOR_DE_EDAD`. El nombre del adulto, con las reglas de `nombreDelSocio` y 160 caracteres. La salida del esquema distingue los dos casos con tipos, sin `any`.

**Guardar el envío.** En la misma transacción y con el gimnasio bloqueado: borra la autorización anterior del envío y, si es menor, crea la nueva con el envío sin correo ni permisos. El correo sale después de confirmar, en segundo plano, y al salir anota `correo_enviado_en` solo si el código sigue siendo el mismo. La respuesta no espera al correo.

**`/v1/firmar`**, sin sesión, sin caché y con `verificarOrigen`:
- `GET /:codigo` → `{ tipo: 'no_disponible' }` o `{ tipo: 'pide_rut', gimnasio }`. 300 por IP cada 15 minutos.
- `POST /:codigo/ver` `{ rut }` → `{ tipo: 'datos', gimnasio, menor: { nombre, apellido, fechaNacimiento, telefono }, adulto: { nombre, relacion }, texto }`, `{ tipo: 'rut_equivocado' }` o `no_disponible`. 30 por IP cada 15 minutos.
- `POST /:codigo/responder` `{ rut, decision: 'rechazar' }` o `{ rut, decision: 'autorizar', nombre, rutAdulto, relacion, mayorDeEdad: true, aceptaCorreo: true, aceptaWhatsapp }` → `{ tipo: 'autorizada', nombre }` o `{ tipo: 'rechazada' }`, más los dos anteriores. Mismo límite.
- Toman el mismo turno del gimnasio que la revisión (`bloquearDatosSocio`) y la fila, y vuelven a exigir el código. El RUT equivocado se cuenta en una transacción que se confirma. El RUT del adulto no puede ser el del menor.
- Aceptar guarda el texto que leyó y deja en el envío el correo del adulto y sus permisos. Después sale la copia: el texto, los datos, quién autorizó y la fecha y hora de Chile. No lleva baja ni depende de sus permisos, porque es su constancia.

**Recepción**, permiso `datos_socio.revisar`, con `veces` para no actuar sobre un envío que cambió:
- `POST /v1/datos-socio/:id/autorizacion/enviar` `{ veces, correo }`: enlace, plazo y contador nuevos, con el correo que recepción confirme. 5 por hora y envío. Espera el resultado: si el correo no sale, lo dice.
- `POST /v1/datos-socio/:id/autorizacion/presencial` `{ veces, nombre, rut, relacion, correo, aceptaCorreo, aceptaWhatsapp }`.
- Las dos devuelven el envío actualizado. Con una respuesta ya dada, 409.
- `esquemaEnvioDatos` suma `autorizacion: { estado: 'pendiente' | 'vencida' | 'bloqueada' | 'aceptada' | 'rechazada', adulto, relacion, correo, enviadoEn, respondidaEn, via } | null`, con `null` por defecto.
- `exigirAutorizacion(tx, envio, ahora)`, en `tomar-envio.ts`: la llaman `aprobarEnvio` y el alta desde un envío; descartar, no. Al terminar, la fila pasa al socio **antes** de borrar el envío. La fecha de los permisos es la de la respuesta (decisión 4), en `revision.ts` y en el alta.
- `declaracionDeEdad` anota `autorizacionId` si la hay; `declaroEdad`, solo en los envíos de la decisión 6.
- La ficha suma `autorizacionDatos: { adulto, relacion, fecha, via } | null`, la más reciente, con `null` por defecto.
- Auditoría: `autorizacion.pedir`, `.enviar`, `.aceptar`, `.rechazar`, `.presencial`, `.purgar`.

- [ ] **Step 1: pruebas que fallan**, una por cada regla de arriba y por cada punto de Review Focus. Además: cada "no disponible" es idéntico byte a byte; el correo no contiene nada escrito en el formulario; nombre con `<b>` escapado en la copia; pasar el límite de correos guarda el envío y responde igual; el correo que falla no rompe el envío; otro gimnasio, 404; la bitácora sin datos personales; un mayor sigue igual que hoy.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** esas pruebas, `datos-socio-*`, `socios*`, `purgas*`, `invariantes`, `carnet*`, `seguridad/*`, `db:drift`, lint y tipos → PASS.
- [ ] **Step 5:** commit `feat(datos-socio): un adulto autoriza los datos de un menor (API)`.

### Task 2: Formulario, página del adulto y recepción

**Files:** Create `apps/admin/src/app/firmar/[codigo]/{page,layout}.tsx`, `apps/admin/src/components/autorizaciones/{firmar,pedir-rut,estado,enviar-de-nuevo,presencial}.tsx`, `apps/admin/e2e/autorizar-datos.spec.ts`. Modify `apps/admin/src/components/datos-socio/{formulario,envio,revisar-envio,sin-ficha}.tsx`, `apps/admin/src/app/(panel)/socios/[id]/page.tsx`, `apps/admin/e2e/datos-socio.spec.ts`, y las listas de rutas públicas y sin indexar donde estén `carnet` y `pagar`.

- El formulario cambia solo al escribir la fecha: el correo y las casillas dejan su lugar a los tres campos del adulto, y lo ya escrito no se pierde si la fecha se corrige.
- `/firmar/<código>` en dos pasos (RUT y respuesta), con foco y errores anunciados, y enlace al aviso de privacidad del gimnasio.
- En la lista, "Esperando a Ana Ejemplo" se ve con el envío cerrado. Abierto, el estado va arriba con sus botones. Mientras falte la respuesta, "Aprobar" y "Crear como socio nuevo" están deshabilitados y se ve por qué; "Descartar" funciona siempre.

- [ ] **Step 1: E2E que fallan**, en escritorio y celular: el menor envía, el adulto autoriza en otra sesión y recepción aprueba; crear socio nuevo; no autorizar; RUT equivocado; enlace reemplazado; enviar de nuevo; autorizó en recepción; corregir la fecha a mayor. La página se completa solo con teclado. Capturas a 1280 y 390 px, sin desborde.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** ese archivo, `datos-socio` y `flujo-principal` en los dos proyectos → PASS.
- [ ] **Step 5:** commit `feat(panel): el adulto autoriza los datos de un menor`.

### Task 3: Textos legales y documentos

**Files:** Modify `apps/admin/src/legal/aviso-privacidad.ts`, `packages/shared/src/legal.ts` (versión), `README.md`, `CLAUDE.md`, `docs/actualizacion.md` si lo describe, y la spec (§4 publicada, tarea 6 reemplazada).

- Aviso de privacidad: "Si tienes menos de 18 años · Tu mamá, papá o tutor debe autorizar que el gimnasio guarde tus datos. Si los envías desde el QR o el enlace del gimnasio, le escribimos un correo para que responda. De esa persona se guardan su nombre, su RUT, su correo, qué es tuyo y la fecha en que respondió. Si se eliminan tus datos, esa constancia se conserva 5 años."
- **Los dos textos (este y el de la autorización) los aprobó el usuario el 2026-12-31.** Si cambia una palabra, se le muestran de nuevo.

- [ ] **Step 1:** código y documentos. **Step 2:** lint, tipos, unitarias y `legal*` → PASS. **Step 3:** commit, PR y CI. **Step 4:** con el OK del usuario, publicar y comprobar en producción con un código inexistente.
