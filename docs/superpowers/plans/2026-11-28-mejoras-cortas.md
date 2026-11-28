# Plan: mejoras cortas

Spec: `docs/superpowers/specs/2026-11-28-mejoras-cortas.md`. Ejecución en la misma sesión, una
mejora por commit, cada una con su prueba de integración escrita primero.

1. `GET /v1/exportaciones/socios` → `apps/api/src/modules/exportaciones/{libro,rutas}.ts`, acción de
   auditoría `exportacion.socios`, botón en `socios/page.tsx`. Prueba: `exportaciones.test.ts`.
2. `GET /v1/gimnasios/:id` y `PATCH /v1/gimnasios/:id` → `esquemaEditarGimnasio`, acción
   `gimnasio.editar`, diálogo en `gimnasios/page.tsx`. Prueba: `gimnasios-editar.test.ts`.
3. Migración `20261128000000_clave_envio`, `claveEnvio` opcional en `esquemaRegistrarPago`,
   `registrarPago` idempotente, el diálogo de pago genera la clave. Prueba: en `pagos.test.ts`.

Revisar: nombres con `=` al inicio en Excel (deben quedar como texto); staff y otro gimnasio no
exportan datos ajenos; correo repetido al editar (409 sin cambios); dos envíos simultáneos con la
misma clave (un pago).
