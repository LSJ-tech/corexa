# Actualiza tus datos: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que el socio escriba sus propios datos desde un QR y recepción complete su ficha con un botón.

**Architecture:** módulo nuevo `apps/api/src/modules/datos-socio/`, con una ruta pública que solo guarda envíos y rutas del panel que los comparan y aprueban. Dos tablas con RLS: el código del QR y los envíos. La comparación vive en `packages/shared`, y la usan igual el panel y la API.

**Tech Stack:** el del repositorio. Sin dependencias ni variables nuevas.

**Spec:** `docs/superpowers/specs/2026-12-25-actualiza-tus-datos-design.md` (aprobada el 2026-12-25).

**Rama:** `actualiza-tus-datos`, desde `main` con la lista de rescate ya fusionada (`e0d4f33`).

## Precisiones respecto del diseño (aprobadas el 2026-12-25)

1. **Si el socio reenvía mientras recepción revisa, no se aprueba a ciegas:** avisa "Este envío cambió. Revísalo de nuevo."
2. **El permiso de WhatsApp o correo vale solo para el número o correo con que se dio.** Si recepción deja el anterior, el permiso no se anota.
3. **Por nombre solo se propone una ficha sin RUT.** Si la ficha ya tiene otro RUT, recepción la busca a mano.
4. **Se pide un celular**, no un fijo: es lo que sirve para WhatsApp.
5. **Los envíos se borran de verdad.** Es la única tabla con datos de personas en que la aplicación puede borrar, porque son datos de paso.

## Global Constraints

- La función nace **apagada**; la enciende el superadmin por gimnasio. Apagada: el QR responde como código inactivo, el panel no la muestra y su API responde 403.
- Permisos nuevos: `datos_socio.revisar` (admin, staff, entrenador) y `datos_socio.codigo` (admin, staff).
- Campos: nombre, apellido, RUT, celular, correo opcional, dos casillas **sin marcar**. No marcar una casilla nunca quita un permiso dado antes.
- Respuesta única al enviar: `Listo. El gimnasio revisará tus datos.` Igual para socio, no socio y reenvío, con demora mínima de 400 ms.
- El gimnasio sale del código. Lo que mande el celular sobre el gimnasio o el socio se ignora.
- Límites: por IP, 40 RUT distintos y 200 solicitudes cada 15 minutos; por RUT y código, 5 envíos por hora; 500 pendientes por gimnasio (reemplazar uno propio no cuenta).
- **Nunca se aprueba sola.** Lo vacío se completa; lo distinto se conserva salvo que recepción lo elija. Mayúsculas y tildes no cuentan como diferencia.
- Plan y "Vence el": opcionales, juntos, y solo si el socio no tiene plan. No crean ningún pago.
- Ficha completa: apellido, RUT, teléfono y membresía no terminada. El contador mira socios activos.
- Se borra al aprobar, al descartar y a los 30 días del último envío.
- Auditoría y registros con ids y nombres de campos, nunca con los datos.
- No se cambian los textos legales ni `VERSION_TERMINOS`. Repositorio público: solo datos ficticios. Las pruebas no dependen de la hora real.

## Review Focus

1. **El socio reenvía entre que recepción mira y aprueba:** 409 y no se guarda nada (Task 3).
2. **Dos personas aprueban el mismo envío:** se aplica una vez; la segunda ve "Este envío ya fue revisado." (Task 3).
3. **El RUT enviado ya es de otra ficha, activa o inactiva:** no deja aprobar y nombra la ficha (Task 3).
4. **Padre e hijo con el mismo teléfono, o dos socios con el mismo nombre:** no se propone a ninguno si hay más de uno (Task 3).
5. **"Vence el" muy atrasado:** antes de guardar se ve cuánto queda debiendo (Task 5).

---

### Task 1: Tablas, interruptor y permisos

**Files:** Create `apps/api/prisma/migrations/20261227000000_actualiza_tus_datos/migration.sql`, `apps/api/tests/integracion/seguridad/datos-socio-aislamiento.test.ts`. Modify `schema.prisma`, `prisma/seed/sembrar.ts`, `packages/shared/src/permisos.ts` y su prueba, `auditoria.ts`, `apps/api/src/lib/db/sin-contexto.ts`, `modules/socios/purga.ts`.

**Produces:**
- `gimnasios.actualizar_datos BOOLEAN NOT NULL DEFAULT false`, que solo escribe el superadmin.
- `codigos_datos(id, gimnasio_id, codigo, creado_por, creado_en, desactivado_en, desactivado_por)`: igual que `carteles_asistencia`, con un solo código activo por gimnasio.
- `envios_datos(id, gimnasio_id, rut, nombre, apellido, telefono, email NULL, acepta_whatsapp, acepta_correo, veces INT DEFAULT 1, creado_en, enviado_en)`, única `(gimnasio_id, rut)`. RLS con `USING` y `WITH CHECK`; permisos `SELECT`, `INSERT`, `DELETE` y `UPDATE` solo de los datos, `veces` y `enviado_en`.
- `codigo_datos_por_codigo(text)` (`SECURITY DEFINER`): solo código activo, gimnasio activo y función encendida. En `sin-contexto.ts`: `buscarCodigoDatos(prisma, codigo): Promise<{ id; gimnasioId; creadoPorId; gimnasio } | null>`.
- `purgar_envios_datos()` (`SECURITY DEFINER`): borra lo de 30 días o más y audita solo ids. La llama `purgarYRegistrar`, que ya corre en la tarea y cada hora.
- `eliminar_datos_socio`: las vigentes más borrar sus envíos (mismo RUT, o mismo teléfono y nombre). `eliminar_gimnasio_vacio`: las dos tablas.
- Acciones `datos_socio.aprobar`, `.descartar`, `.crear_codigo`, `.desactivar_codigo`, `.purgar`.

- [ ] **Step 1: pruebas que fallan:** un gimnasio no lee, crea, cambia ni borra envíos ni códigos de otro; sin contexto no se ve nada; el administrador no puede encender la función ni por SQL; el código no resuelve apagado, cambiado, con la función apagada o el gimnasio inactivo; purga a los 29 y 30 días; eliminar un socio borra sus envíos y no los de un familiar con el mismo teléfono; eliminar un gimnasio vacío.
- [ ] **Step 2:** FAIL. **Step 3:** migración y código. **Step 4:** esas pruebas, `socios-eliminar-datos*`, `gimnasios-alta-baja`, la purga y `db:drift` → PASS.
- [ ] **Step 5:** commit `feat: base de Actualiza tus datos`.

### Task 2: El envío del socio

**Files:** Create `packages/shared/src/esquemas/datos-socio.ts`, `apps/api/src/modules/datos-socio/rutas-publicas.ts`, `codigos.ts`, `apps/api/tests/integracion/gestion/datos-socio-envio.test.ts`. Modify `modules/asistencia/limite-cartel.ts` (reutilizarlo), `app.ts`.

**Produces:**
- `GET /v1/mis-datos/:codigo` → `{ gimnasio }`; `POST /v1/mis-datos/:codigo` con `esquemaEnviarDatos` → 200 `{ mensaje }`. Públicas, con verificación de origen como el cartel.
- `GET`, `POST` y `POST /desactivar` en `/v1/datos-socio/codigo`, como los carteles, con `datos_socio.codigo`.
- Código inactivo: 404 `Este código ya no está activo. Acércate a recepción.` Límite de 500: 429 `El gimnasio tiene muchos datos por revisar. Avisa en recepción.`

- [ ] **Step 1: pruebas que fallan:** guarda con mayúscula inicial y RUT normalizado; cuerpo de respuesta idéntico para socio, no socio y reenvío; reenviar reemplaza datos y permisos y suma `veces`; dos envíos a la vez del mismo RUT dejan uno; el gimnasio del cuerpo se ignora; fijo, RUT inválido y casilla de correo sin correo → 400; cada límite en su borde; 500 pendientes a la vez no se pasan; la ficha del socio no cambia; roles y función apagada en las rutas del código; ni el código ni los datos aparecen en los registros.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS, más las pruebas del cartel.
- [ ] **Step 5:** commit `feat: el socio envía sus datos`.

### Task 3: Revisar, aprobar y descartar

**Files:** Create `packages/shared/src/datos-socio.ts` y su prueba, `apps/api/src/modules/datos-socio/revision.ts`, `rutas.ts`, `apps/api/tests/integracion/gestion/datos-socio-revision.test.ts`. Modify `modules/importaciones/validar.ts` (exportar `buscadorDePersonas`), `modules/importaciones/rutas.ts` (`inicioDe` pasa a `packages/shared/src/pagos.ts` como `inicioDesdeVencimiento`).

**Produces:**
- `compararDatos(envio, ficha): { campo: 'nombre'|'apellido'|'rut'|'telefono'|'email'; estado: 'igual'|'completa'|'distinto' }[]` y `permisosNuevos(envio, fichaFinal): { whatsapp: boolean; correo: boolean }`.
- `GET /v1/datos-socio` → `{ incompletas, activos, envios: EnvioDatos[] }`, del más antiguo al más nuevo. `EnvioDatos = { id, nombre, apellido, rut, telefono, email, aceptaWhatsapp, aceptaCorreo, veces, enviadoEn, propuesta: { socioId, por: 'rut'|'telefono'|'nombre' } | null }`.
- `POST /v1/datos-socio/:id/aprobar` con `{ veces, socioId, cambiar: Campo[], membresia?: { planId, vencimiento } }` → 200 con la ficha. `DELETE /v1/datos-socio/:id` → 204.

Reglas: bloquear primero el envío y después al socio; comparar otra vez en el servidor; `veces` distinto → 409; el permiso se guarda con la fecha del envío y repone el aviso omitido (`reponerAvisoOmitido`); la membresía se crea como en la importación (`inicioDesdeVencimiento`, día de pago = día del vencimiento) y se audita como `membresia.crear`; el envío se borra en la misma transacción.

- [ ] **Step 1: pruebas que fallan:** los cinco puntos de Review Focus que tocan la API; propuesta por RUT, por teléfono, por nombre, con varias candidatas y sin ninguna; ficha con otro RUT no se propone; lo vacío se completa y lo distinto queda igual hasta elegirlo; completar un RUT pendiente; permisos con el número elegido, con el anterior y sin marcar; plan solo si no tiene, inactivo rechazado, sin crear pagos; socio eliminado o de otro gimnasio 404; descartar dos veces; los tres roles 200; apagada 403; auditoría sin datos.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS, más importaciones; la lista con 2.000 socios y 500 envíos bajo 300 ms.
- [ ] **Step 5:** commit `feat: aprobar los datos que envían los socios`.

### Task 4: Página del socio, QR e interruptor

**Files:** Create `apps/admin/src/app/mis-datos/[codigo]/page.tsx`, `apps/admin/src/app/mis-datos/[codigo]/privacidad/page.tsx`, `apps/admin/src/components/datos-socio/formulario.tsx`, `codigo.tsx`, `apps/admin/src/app/(panel)/socios/datos/cartel/page.tsx`, `apps/admin/e2e/datos-socio.spec.ts`. Modify el `PATCH /v1/gimnasios/:id`, la página del gimnasio del superadmin y la sesión (`usuario.gimnasio.actualizarDatos`).

Textos: `Actualiza tus datos`; `Celular`; `Correo (opcional)`; `Quiero recibir avisos por WhatsApp`; `Quiero recibir avisos por correo`; `Enviar`; `Cómo usamos tus datos` (abre el aviso de privacidad vigente); panel `QR para actualizar datos`, `Crear QR`, `Copiar enlace`, `Imprimir cartel`, `Cambiar QR`, `Desactivar QR`; superadmin `Actualiza tus datos`, con `Enciéndela solo con la revisión legal del aviso de privacidad.`

- [ ] **Step 1: E2E que falla:** el superadmin la enciende; el staff crea el QR y copia el enlace, el entrenador no lo ve; un socio envía a 375 px sin desplazamiento horizontal; errores por campo antes de enviar; sin conexión conserva lo escrito; código desactivado.
- [ ] **Step 2:** FAIL. **Step 3:** implementar con `components/ui`. **Step 4:** ese archivo, `cartel` y `gimnasios` → PASS.
- [ ] **Step 5:** commit `feat: página para que el socio actualice sus datos`.

### Task 5: Pantalla "Datos por aprobar"

**Files:** Create `apps/admin/src/app/(panel)/socios/datos/page.tsx`, `apps/admin/src/components/datos-socio/revisar.tsx`. Modify `socios/page.tsx` (enlace con contador), `e2e/datos-socio.spec.ts`.

El primer envío se ve abierto; al aprobarlo se abre el siguiente. Textos: `Datos por aprobar`; `Faltan 214 de 327 fichas por completar`; `Parece ser: Ana Ejemplo (coincide el RUT)`, `(coinciden nombre y teléfono)`, `(coincide el nombre)`; `Es otra persona`; `Busca al socio`; `Dejar` y `Cambiar`; `Enviado 2 veces`; `Vence el`; `Queda al día` o `Queda debiendo 2 meses: $50.000`; `Aprobar`; `Descartar`, con confirmación; vacío `No hay datos por aprobar.`; sin ficha `Si no está en Socios, descártalo e inscríbelo con "Nuevo socio".`

- [ ] **Step 1: E2E que falla:** aprobar completando RUT, teléfono y plan; el contador baja; dato distinto parte en `Dejar`; "Es otra persona" y buscar; vencimiento atrasado muestra la deuda; el envío cambió mientras se revisaba; descartar; un entrenador aprueba; escritorio y celular.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** ese archivo, `rut-pendiente`, `importacion-flexible` y `usuarios-roles` → PASS.
- [ ] **Step 5:** commit `feat: pantalla de datos por aprobar`.

### Task 6: Documentación y verificación final

**Files:** Modify `README.md` (**Actualiza tus datos**), `CLAUDE.md` (solo Estado del proyecto), la especificación.

- [ ] **Step 1:** documentación, con lo pendiente de la revisión legal: la frase del aviso de privacidad y los menores de edad.
- [ ] **Step 2:** lint, tipos, unitarias, integración completa, `db:drift`, E2E completo, build y formato → en verde.
- [ ] **Step 3:** revisión de la rama completa y correcciones.
- [ ] **Step 4:** commit `docs: Actualiza tus datos`. Subir la rama y abrir el PR (autorizado el 2026-12-25), sin fusionarlo.
