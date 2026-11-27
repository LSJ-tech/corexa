# Sprint 3

> Reglas generales en `CLAUDE.md` (secciones 12 y 13). Requiere el Sprint 2 aprobado.

## Objetivo

Que los recordatorios de cobranza salgan solos, sin duplicados y respetando el consentimiento de cada socio.

## Etapas

### 1. Mensajería
- Tablas `recordatorios` y `ejecuciones_job`.
- Interfaz `CanalMensajeria` con `ConsolaFake` (con fallos configurables), `ResendCorreo` y `WhatsAppCloudApi`.
- Modo `fake` por defecto fuera de producción; modo `real` con validación estricta de configuración.
- Las integraciones reales se activan solo cuando existan credenciales y plantillas aprobadas. Hasta entonces se prueban en modo fake.

### 2. Job de recordatorios
- `apps/api/src/jobs/recordatorios.ts` según `CLAUDE.md`, sección 12: cron `0 11-15 * * *` UTC, ventana 09:00–20:59 de Chile, bloqueo de concurrencia, idempotencia, recuperación de días sin ejecución, reintentos controlados, logs estructurados.
- Tipos `preventivo`, `vencido` y `moroso` con sus reglas y límites por ciclo.

### 3. Pago recibido
- Al registrar un pago válido se genera el aviso `pago_recibido` (WhatsApp o correo según consentimiento), sin bloquear el pago si falla y sin duplicados.

### 4. Lista de morosos
- Socio, teléfono, correo, plan, vencimiento, días de atraso, renovación pendiente, último recordatorio (fecha, canal y estado) y acciones (registrar pago, WhatsApp manual).

### 5. Configuración del gimnasio
- Editar `dias_aviso` (1 a 15) y `dias_gracia` (0 a 30), con auditoría.

### 6. Recuperación de contraseña
- Flujo "Olvidé mi contraseña" por correo (Resend o fake), con token de un solo uso con hash, expiración corta y respuesta que no permite saber si el correo existe.

### 7. Tests
- Preventivo una sola vez por ciclo.
- Vencido el día siguiente al vencimiento, una sola vez.
- Moroso cada 7 días, máximo 3 con éxito por ciclo; un pago reinicia el ciclo.
- No se repite el mismo aviso; los reintentos no cuentan como avisos nuevos.
- WhatsApp falla y el correo está autorizado: se envía por correo. Si el correo no está autorizado: no se envía.
- Sin consentimiento: queda `omitido`.
- Ejecución fuera de la ventana: no envía. Prueba la ventana en horario de verano y de invierno de Chile.
- Dos ejecuciones concurrentes no duplican; un reinicio a mitad de la ejecución no duplica los enviados.
- Membresías congeladas o terminadas no reciben avisos.
- El modo fake nunca envía mensajes reales.
- `pago_recibido` no se duplica.
- Recuperación de contraseña: token de un solo uso, expirado, reutilizado.

## Criterios de aceptación
- [ ] El job corre en modo fake con el seed y genera exactamente los avisos esperados.
- [ ] Ejecutarlo dos veces el mismo día no envía nada nuevo.
- [ ] La lista de morosos muestra el último recordatorio de cada socio.
- [ ] La configuración de días de aviso y gracia cambia los estados y los avisos.
- [ ] La recuperación de contraseña funciona en modo fake.
- [ ] Tests, CI, lint, typecheck y build pasan.
- [ ] README (incluida la configuración de Meta y Resend) y "Estado del proyecto" actualizados.

No iniciar el Sprint 4 sin mi aprobación.
