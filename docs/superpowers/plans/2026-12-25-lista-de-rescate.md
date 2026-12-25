# Lista de rescate: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que el gimnasio vea qué socios con plan dejaron de venir, les escriba por WhatsApp y sepa quién volvió.

**Architecture:** módulo nuevo `apps/api/src/modules/rescate/` con una consulta sobre `asistencias` y una tabla `contactos_rescate`; pestaña nueva en Asistencia. Un interruptor por gimnasio, que maneja el superadmin, abre la función.

**Tech Stack:** el del repositorio. Sin dependencias ni variables nuevas.

**Spec:** `docs/superpowers/specs/2026-12-25-lista-de-rescate-design.md` (aprobada el 2026-12-25).

## Cambios respecto del primer diseño (aprobados el 2026-12-25)

1. **El interruptor lo maneja el superadmin**, en la página de cada gimnasio, y no el gimnasio en Configuración: así nadie lo enciende antes de la revisión legal.
2. **Con la función apagada, "Dejaron de venir" sigue como está.** El enlace a Rescate lo reemplaza solo al encenderla.
3. **Se guarda la fecha de reactivación** de una membresía (`membresias.reactivada_el`). Sin ella, quien vuelve de un congelamiento aparecería ese mismo día como ausente.

## Global Constraints

- La función nace **apagada** en todos los gimnasios. Apagada: la API responde 403 y la pestaña no se ve.
- Roles: administrador, staff y entrenador, con el permiso `rescate.gestionar`. `reportes.ver` no cambia.
- Aparece quien está activo, con membresía `activa`, no moroso, con al menos un ingreso válido, y 7 días o más desde lo más reciente entre su último ingreso, el inicio y la reactivación de su membresía.
- Grupos: 7 a 14, 15 a 29, 30 o más. Un contacto oculta por 14 días. "Contactados" muestra 30 días.
- "Volvió": ingreso no anulado con `registrado_en` posterior al contacto.
- Fechas en hora de Chile. Los ingresos anulados no cuentan.
- WhatsApp solo con celular válido y `acepta_whatsapp`. El sistema nunca afirma que se envió.
- Texto exacto: `Hola {nombre}, te echamos de menos en {gimnasio}. ¿Todo bien? Si necesitas ayuda para retomar, cuéntanos. ¡Te esperamos!`
- El RUT, la deuda y el correo no salen en esta API. El teléfono sale solo si se le puede escribir.
- No se cambian los textos legales ni `VERSION_TERMINOS`: la frase propuesta queda en la especificación.
- Repositorio público: solo datos ficticios. No correr integración y E2E a la vez. Integración exige el consentimiento del usuario para `corexa_test`.

## Review Focus

1. **Dos personas marcan al mismo socio a la vez:** queda un contacto; la segunda ve quién lo hizo (Task 3).
2. **Socio recién reactivado o con plan recién asignado:** no aparece hasta 7 días después (Task 2).
3. **Gimnasio que dejó de registrar ingresos:** se ve el aviso, no una lista con todos sus socios (Task 2).
4. **Se eliminan los datos de un socio contactado, o un gimnasio vacío:** funciona y borra sus contactos (Task 1).
5. **Se anula el ingreso con que "volvió":** deja de figurar como que volvió (Task 2).

---

### Task 1: Tabla, interruptor y permisos

**Files:** Create `apps/api/prisma/migrations/20261226000000_lista_de_rescate/migration.sql`, `apps/api/tests/integracion/seguridad/rescate-aislamiento.test.ts`. Modify `schema.prisma`, `prisma/seed/sembrar.ts`, `packages/shared/src/permisos.ts` y su prueba, `auditoria.ts`, `apps/api/src/modules/socios/acciones-membresia.ts`.

**Produces:**
- `contactos_rescate(id, gimnasio_id, socio_id, usuario_id, creado_en, anulado_en)`, llave `(gimnasio_id, socio_id)` a `socios` y `usuario_id` a `usuarios`; RLS por gimnasio con `USING` y `WITH CHECK`; permisos `SELECT`, `INSERT` y `UPDATE (anulado_en)`.
- `gimnasios.lista_rescate BOOLEAN NOT NULL DEFAULT false`, que solo escribe el superadmin; `membresias.reactivada_el DATE NULL`, que llena `reactivarMembresia`.
- Permiso `rescate.gestionar`; acciones `rescate.contactar` y `rescate.anular_contacto`.
- `eliminar_datos_socio` y `eliminar_gimnasio_vacio`: las vigentes más `DELETE FROM contactos_rescate`.

- [ ] **Step 1: pruebas que fallan:** un gimnasio no lee, crea ni anula contactos de otro; no se cruza un socio de otro gimnasio; sin contexto no se ve nada; la aplicación no puede borrar; el administrador no puede encender `lista_rescate` ni por SQL en su contexto; eliminar un socio contactado con y sin historial; eliminar un gimnasio vacío; reactivar guarda la fecha.
- [ ] **Step 2:** correrlas → FAIL. **Step 3:** migración y código. **Step 4:** esas pruebas, `socios-eliminar-datos*`, `gimnasios-alta-baja`, `congelar` y `db:drift` → PASS.
- [ ] **Step 5:** commit `feat: base de la lista de rescate`.

### Task 2: Consulta

**Files:** Create `apps/api/src/modules/rescate/consultas.ts`, `rutas.ts`, `packages/shared/src/esquemas/rescate.ts`, `apps/api/tests/integracion/gestion/rescate.test.ts`. Modify `packages/shared/src/asistencia.ts`, `whatsapp.ts` y su prueba, `app.ts`.

**Produces:**
- `DIAS_RESCATE = 7`, `DIAS_OCULTO_TRAS_CONTACTO = 14`, `DIAS_CONTACTADOS = 30`; `grupoDeRescate(dias): '7_14' | '15_29' | '30_mas'`; `textoWhatsappRescate({ nombre, gimnasio }): string`.
- `GET /v1/rescate` → `{ confiable: boolean, sinMarcar: number, porContactar: SocioRescate[], contactados: Contactado[] }`. `SocioRescate = { socioId, nombre, apellido, plan, dias, grupo, telefono: string | null }`. `Contactado = { id, socioId, nombre, apellido, contactadoPor, contactadoEn, volvioEl: string | null, sePuedeDeshacer: boolean }`.
- `confiable` es falso si el gimnasio no tiene ingresos válidos en los últimos 7 días; entonces `porContactar` va vacío.

- [ ] **Step 1: pruebas que fallan:** 6 días no, 7 sí; bordes 14/15 y 29/30; ingreso anulado; congelado, moroso, inactivo y sin plan fuera; vencido en gracia dentro; plan recién asignado y reactivado; nunca marcó solo suma en `sinMarcar`; no confiable; contacto de 13 días oculta y de 14 reaparece; volvió y se anula ese ingreso; teléfono nulo sin permiso o con fijo; cerca de medianoche en Chile; los tres roles 200; apagada 403; sin sesión 401.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS, y la consulta con 2.000 socios bajo 200 ms.
- [ ] **Step 5:** commit `feat: consulta de la lista de rescate`.

### Task 3: Marcar y deshacer

**Files:** Create `apps/api/src/modules/rescate/contactos.ts`. Modify `rutas.ts`, `rescate.test.ts`.

**Produces:** `POST /v1/rescate/:socioId/contactos` → 201 con el `Contactado`; 200 con el que ya existe si hay uno vigente de menos de 14 días. `DELETE /v1/rescate/contactos/:id` → 204; solo el mismo día de Chile, cualquiera de los tres roles; después, 409.

- [ ] **Step 1: pruebas que fallan:** crear, repetir, dos a la vez (bloquear la fila del socio; queda uno), socio de otro gimnasio 404, deshacer el mismo día y al siguiente, auditoría con ids y sin datos personales, función apagada 403.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5:** commit `feat: marcar a quién se contactó`.

### Task 4: Pantallas

**Files:** Create `apps/admin/src/components/asistencia/rescate.tsx`, `apps/admin/e2e/rescate.spec.ts`. Modify `asistencia/page.tsx`, `reportes.tsx`, la página del gimnasio del superadmin, el `PATCH /v1/gimnasios/:id` y la sesión (`usuario.gimnasio.listaRescate`, para mostrar la pestaña).

Textos: pestaña `Rescate`; `Por contactar`; `7 a 14 días`, `15 a 29 días`, `30 días o más`; `Ya lo contacté`; `Deshacer`; `Sin permiso de WhatsApp`; `Contactados en los últimos 30 días`; `Volvió el 24-12-2026`; vacío `Nadie lleva 7 días sin venir.`; no confiable `Hace 7 días o más que no se registran ingresos, así que esta lista no sería confiable.`; superadmin `Lista de rescate`, con `Enciéndela solo con la revisión legal del aviso de privacidad.`

- [ ] **Step 1: E2E que falla:** apagada no se ve la pestaña y el reporte sigue; el superadmin la enciende; el entrenador ve Rescate pero no Reportes; el enlace de WhatsApp lleva el texto exacto; marcar, deshacer y recargar; a 375 px sin desplazamiento horizontal.
- [ ] **Step 2:** FAIL. **Step 3:** implementar con `components/ui`. **Step 4:** ese archivo, `asistencia`, `gimnasios`, `panel` y `usuarios-roles` → PASS.
- [ ] **Step 5:** commit `feat: pantalla de la lista de rescate`.

### Task 5: Documentación y verificación final

**Files:** Modify `README.md` (**Lista de rescate**), `CLAUDE.md` (solo Estado del proyecto), la especificación.

- [ ] **Step 1:** documentación, con la frase para la revisión legal.
- [ ] **Step 2:** lint, tipos, unitarias, integración completa, `db:drift`, E2E completo, build y formato → en verde.
- [ ] **Step 3:** revisión de la rama completa y correcciones.
- [ ] **Step 4:** commit `docs: lista de rescate`. Subir la rama y abrir el PR (autorizado el 2026-12-25), sin fusionarlo.
