# Sprint 4

> Reglas generales en `CLAUDE.md`. Requiere el Sprint 3 aprobado.

## Objetivo

Que el dueño vea el estado de su negocio en un vistazo y que la plataforma quede desplegada en Render, lista para el piloto con Gimnasio Cosmos.

## Etapas

### 1. Dashboard
- Socios activos; al día, por vencer, vencidos, morosos y congelados.
- Pagos de hoy, ingresos del mes (solo pagos válidos) y por medio de pago, comparación con el mes anterior.
- Vencimientos de la semana y alertas relevantes (por ejemplo, recordatorios fallidos).
- Todo calculado desde datos reales; visible completo solo para admin.

### 2. Historiales
- Por socio: pagos, membresías, recordatorios, anulaciones y eventos relevantes.

### 3. Exportaciones
- Excel de socios, pagos, morosos y reportes básicos, con filtros.
- Exportar los datos de un socio específico (derecho de acceso a sus datos).
- Nunca información de otro gimnasio.

### 4. Despliegue
- `render.yaml` con API, admin, PostgreSQL y Cron Job (`0 11-15 * * *`).
- Health checks, logging, variables de entorno documentadas, migraciones en producción con el rol de migraciones.
- Guías: despliegue, actualización, respaldo y restauración (incluida la restauración de un solo gimnasio).
- Ninguna credencial real en archivos.

### 5. Tests
- Cálculos del dashboard contra datos conocidos del seed.
- Exportaciones con aislamiento multi-tenant.
- E2E del flujo completo: login, buscar moroso, registrar pago, ver dashboard actualizado.

## Criterios de aceptación
- [ ] El dashboard coincide con los datos del seed.
- [ ] Las exportaciones abren correctamente en Excel y solo contienen datos del gimnasio.
- [ ] La plataforma está desplegada en Render siguiendo la guía, con el Cron Job activo en modo fake.
- [ ] Existe un procedimiento probado de respaldo y restauración.
- [ ] Tests, CI, lint, typecheck y build pasan.
- [ ] README de producción y "Estado del proyecto" actualizados.

Al cerrar este sprint, el MVP queda listo para el piloto. Esperar mi aprobación para activar el modo real de mensajería.
