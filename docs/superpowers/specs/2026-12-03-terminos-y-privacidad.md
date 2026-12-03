# Términos de uso, acuerdo de tratamiento de datos y aviso de privacidad (2026-12-03)

Pedido y **aprobado por el usuario** ("ambos"; "yo como persona natural, hazlo altiro en producción no
más y después lo vamos mejorando"). Es una **primera versión**: los textos no los revisó un abogado
todavía (los revisará la esposa del usuario) y se mejoran después. Por eso cada texto lleva versión.

## Intención

COREXA se vende a gimnasios que guardan datos personales de sus socios (RUT, teléfono, pagos,
asistencia). Con la Ley 21.719 (en vigor desde el 1 de diciembre de 2026, según la BCN y la Cámara; hay
un proyecto para aplazarla un año, sin confirmar) hacen falta dos documentos distintos:

- El **gimnasio** es el *responsable* de los datos de sus socios y **COREXA** es su *encargado*: por eso
  el administrador acepta unos **términos de uso con un acuerdo de tratamiento de datos**.
- Los **socios** necesitan un **aviso de privacidad** que diga qué datos se guardan, para qué y cómo
  ejercer sus derechos. Lo publica el gimnasio (el responsable).

## Decisiones

- **El proveedor es el usuario como persona natural**, con un ajuste editable por el superadmin
  (`ajustes_plataforma`, clave `datos_proveedor`: nombre, RUT, domicilio y correo). No está en el
  código ni en el repositorio, y al formalizar la empresa se cambia en el panel (Planes comerciales →
  *Quién presta el servicio*), sin redeploy.
- **Mientras ese ajuste esté vacío nadie queda bloqueado** y no se puede aceptar (409): no hay un texto
  completo que aceptar. En cuanto se completa, el administrador de cada gimnasio debe aceptar.
- **Acepta solo el administrador** (`terminos.aceptar`), una vez por gimnasio y versión. El staff, el
  superadmin y el **soporte** no quedan bloqueados, y el soporte **no puede aceptar** por el gimnasio.
- **Queda registrado** quién, cuándo y qué versión (`aceptaciones_terminos`, solo lectura e inserción:
  nunca se cambia ni se borra) y en la auditoría (`terminos.aceptar`).
- **Versionado:** `VERSION_TERMINOS` (en `packages/shared/src/legal.ts`). Cambiar el texto exige subir la
  versión; así todos los administradores vuelven a aceptar y la aceptación de una versión vieja no vale.
- **El aviso de privacidad es público** y por gimnasio: `/privacidad/<código del cartel>`, enlazado desde
  la página del cartel QR, que es donde el socio escribe su RUT. El gimnasio sale del código del cartel,
  igual que en el cartel.
- **Los textos están en el código** (`apps/admin/src/legal/`), no en la base: se revisan en un cambio y
  quedan versionados.

## Cómo funciona

1. La sesión trae `terminosPendientes` (solo para el administrador del gimnasio, sin soporte, con datos
   del proveedor y sin aceptación de la versión vigente).
2. El panel manda a `/aceptar-terminos` (mismo patrón que el cambio de contraseña temporal). Ahí se lee
   el texto con los datos del proveedor, se marca "Leí y acepto" y se acepta.
3. `GET /v1/terminos` (texto vigente, proveedor, cuándo aceptó) y `POST /v1/terminos/aceptar`
   (`{ version }`; 409 si no es la vigente o faltan datos del proveedor; idempotente).

## Lo que declaran los textos

Datos que se tratan (RUT, nombre, teléfono, correo, fecha de nacimiento y sexo opcionales, plan, pagos,
ingresos, consentimientos); proveedores (Render en Estados Unidos, Resend, Cloudflare y, si se activa,
Meta/WhatsApp), con la **transferencia internacional**; acceso de soporte (8 horas, auditado, visible al
dueño); aviso de incidentes en 72 horas; derechos de los socios a través del gimnasio; devolución y
eliminación de datos a solicitud en 30 días; responsabilidad limitada a lo pagado en 12 meses.

## Pendiente y para mejorar

- **Revisión legal** de los dos textos (la hace la esposa del usuario). Los plazos (72 horas, 30 días,
  12 meses) y la limitación de responsabilidad son propuestas mías, no decisiones del usuario.
- La eliminación de datos al término del servicio es **manual** (a solicitud); no hay un proceso
  automático ni un plazo de conservación por tipo de dato.
- El aviso de privacidad no muestra datos de contacto del gimnasio: manda a recepción.
- Un contacto del gimnasio para pedir derechos (correo) como dato configurable.
- Páginas públicas de los términos y de la política general de COREXA (hoy solo se ven al aceptar).
- Boletas y facturas de la suscripción: dependen de formalizar DevQuad ante el SII.

## Pruebas

Integración (`terminos.test.ts`, 9): sin datos del proveedor nadie se bloquea y no se puede aceptar;
guardar el proveedor no toca los datos de transferencia ni deja el texto en la auditoría; solo el
administrador queda pendiente; aceptar queda registrado y auditado y es idempotente; versión distinta
rechazada; lo aceptado por un gimnasio no vale para otro; el soporte no queda bloqueado ni acepta; una
aceptación de otra versión no vale. Comprobado con un sabotaje (el bloqueo nunca pide aceptar): 3 fallan.
E2E (`terminos.spec.ts`): el superadmin completa el proveedor, el administrador acepta y recargar no lo
vuelve a pedir, y el socio llega al aviso desde el cartel. Deja la base sin esos datos al terminar.
