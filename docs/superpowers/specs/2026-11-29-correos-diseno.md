# Correos con diseño — 2026-11-29

Aprobado por el usuario (maqueta con diseño y, después, "la contraseña dejala como botón").

## Intención

Que los correos a administradores y socios se vean como un producto serio y no como texto
suelto (el de acceso llegó a "no deseado" en Outlook).

## Alternativas

| Decisión | Opciones | Elegida |
| --- | --- | --- |
| Estilo | Sobrio / con una pieza por tipo | **Pieza por tipo** (carnet, comprobante, fecha, credencial) |
| Acceso del administrador | Contraseña temporal en el correo / botón para crearla | **Botón** |

## Diseño

- Un solo módulo de piezas HTML con tablas y estilos en línea. Todo dato se escapa. Sin
  dependencias nuevas. Los textos en texto plano se mantienen.
- Marca: administradores ven COREXA Gym con el isotipo (`/brand/icono-192.png`); socios ven el
  nombre de su gimnasio. Pie "COREXA Gym, un producto de DevQuad".
- Avisos de cobranza y pago: el párrafo sigue siendo el de la plantilla (igual que WhatsApp).
  En el aviso de atraso nunca aparece "moroso".

## Acceso del administrador

- El correo no lleva contraseña: lleva "Crear mi contraseña" a `/restablecer#token=…`.
- Enlace de un solo uso, **72 horas** (decisión de Claude; la recuperación sigue en 30 min).
  Función nueva `recuperacion_crear_invitacion`, igual a la de recuperación salvo el plazo. La
  invalidan los mismos cambios (otro enlace, contraseña, correo o estado).
- El superadmin sigue viendo la contraseña temporal en pantalla como respaldo.

## Restricciones

Rama `correos-diseno`; publicar solo con el OK del usuario. La migración solo agrega una
función. No probado hasta enviar correos reales: cómo lo muestran Gmail y Outlook.
