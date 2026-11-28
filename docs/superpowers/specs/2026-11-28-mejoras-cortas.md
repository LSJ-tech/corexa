# Mejoras cortas (aprobadas por el usuario el 2026-11-28)

Objetivo: cubrir lo que promete la propuesta a Cosmos (entregar socios y pagos en Excel) y corregir
dos huecos de operación antes de que use datos reales.

## Alcance

1. **Exportar a Excel** (solo admin, permiso `reportes.ver`): un archivo con las hojas "Socios"
   (incluye inactivos) y "Pagos" (incluye anulados, marcados). Cada descarga queda auditada, sin
   datos personales en la auditoría. Botón en Socios.
2. **Editar gimnasio y administrador** (solo superadmin): nombre, teléfono y RUT del gimnasio;
   nombre y correo del administrador. Si cambia el correo: contraseña temporal nueva, cambio
   obligatorio, sesiones revocadas y correo de bienvenida a la dirección nueva.
3. **Pagos idempotentes:** el formulario envía `claveEnvio` (UUID). Columna `pagos.clave_envio`
   (nula en los pagos anteriores) y única por gimnasio. Reenvío con la misma clave y los mismos
   datos: 200 con el pago existente, sin aviso nuevo. Con otros datos o ya anulado: 409.

Fuera: logotipo (faltan los SVG oficiales en `brand/`).

## Alternativas descartadas

- Exportar en dos archivos CSV: Excel en Chile abre mal los CSV (separador y tildes).
- Editar el correo sin cambiar la contraseña: quien recibió la anterior por error seguiría entrando.
- Evitar duplicados solo en el panel (ya se hace) o por monto y fecha: no cubre reintentos de red
  y bloquearía pagos reales iguales.
