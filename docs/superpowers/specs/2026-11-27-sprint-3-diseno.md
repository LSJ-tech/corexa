# Sprint 3: decisiones de diseño

Fecha: 2026-11-27. Estado: **aprobada por el usuario el 2026-11-27**. El alcance está en `docs/sprints/sprint-3.md`
y las reglas en `CLAUDE.md`, secciones 12 y 13.

## Ya decidido por el usuario (2026-11-27)

- Sprint 2 aprobado.
- **Correo real con Resend.** WhatsApp sigue simulado hasta tener cuenta de Meta y plantillas aprobadas.
- **La tarea diaria queda programada, sin activarse** en la demo (los Cron Jobs de Render son de pago).
- Commit y push de cada paso probado, sin preguntar, durante el Sprint 3.

## Propuestas que cambian lo escrito o necesitan tu visto bueno

### 1. Modo por canal, no uno solo
`CLAUDE.md` define `MENSAJERIA_MODO=fake|real`, y `real` exige tener todo configurado. Con correo real y
WhatsApp pendiente eso no sirve. Propuesta:
- `CORREO_MODO=fake|real` (con `real` exige `RESEND_API_KEY` y `CORREO_REMITENTE`).
- `WHATSAPP_MODO=fake|real|apagado` (con `real` exige `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` y
  `WHATSAPP_API_VERSION`).
- Fuera de producción, el valor por defecto es `fake`. En tests, siempre `fake`.

### 2. WhatsApp "apagado" en la demo
Con WhatsApp en modo simulado, un socio que acepta WhatsApp y correo quedaría como "enviado" sin que le
llegue nada. En la demo, WhatsApp va **apagado**: se intenta por correo si lo aceptó; si no, el aviso
queda `omitido` con el motivo "WhatsApp no configurado". Para WhatsApp sigue el botón manual.

### 3. Protección contra correos a direcciones equivocadas
La demo tiene datos de prueba y enviar a direcciones inventadas daña la reputación de tu dominio.
`CORREO_SOLO_A` (lista opcional): si está definida, solo salen correos a esas direcciones y los demás
quedan `omitido` ("fuera de la lista de prueba"). En la demo se configura con tu correo.

### 4. Remitente
`COREXA Gym <avisos@devquad.cl>`, con el dominio ya verificado en Resend. El correo se envía por la API
HTTP de Resend (Render bloquea SMTP).

### 5. Recuperación de contraseña
- Enlace por correo que vence en 30 minutos, de un solo uso; se guarda solo su hash.
- La respuesta es siempre "Si el correo está registrado, te enviamos un enlace", exista o no.
- Límite: 3 solicitudes por hora por IP y por correo.
- Al cambiar la contraseña se cierran las sesiones abiertas.
- La URL del enlace usa `APP_URL` (en la demo, `https://corexa.devquad.cl`).

### 6. Tarea de recordatorios sin activar
El script `apps/api/src/jobs/recordatorios.ts` y su definición de cron quedan escritos, probados y
documentados, pero el Cron Job **no se agrega a `render.yaml`** (Render lo cobraría). Se puede ejecutar
a mano con `pnpm --filter @corexa/api job:recordatorios`. En la demo, entonces, los avisos automáticos
no salen solos; sí salen `pago_recibido` (al registrar un pago) y la recuperación de contraseña.

## Lo que tendrás que hacer tú

Crear una clave de API en Resend y ponerla en Render (`corexa-api` → Environment → `RESEND_API_KEY`),
junto con `CORREO_MODO=real`, `CORREO_SOLO_A` con tu correo y `APP_URL`. La clave nunca va al repositorio
ni al chat.
