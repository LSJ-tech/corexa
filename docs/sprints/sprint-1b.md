# Sprint 1B

> Reglas generales en `CLAUDE.md`. Requiere el Sprint 1A aprobado.

## Objetivo

Que un gimnasio pueda darse de alta y administrar sus planes y socios desde un panel profesional y responsive.

## Etapas

### 0. Propuesta visual COREXA (antes de cualquier pantalla)
- Presentar la propuesta de `docs/marca.md`, sección 9, y esperar mi aprobación.
- Una vez aprobada: design tokens y componentes base en Tailwind + `packages/ui`, fuentes con `next/font`, favicon e íconos PWA rasterizados desde `brand/corexa-isotipo.svg`.

### 1. Superadmin
- Listar gimnasios, crear gimnasio con su admin inicial (contraseña temporal), activar y desactivar gimnasio.
- Todas sus acciones auditadas.

### 2. Usuarios del gimnasio
- El admin crea, lista, edita y desactiva usuarios staff (contraseña temporal con cambio obligatorio).
- Desactivar un usuario revoca sus sesiones.

### 3. Planes
- Crear, listar, ver, editar, activar y desactivar (nunca borrar un plan con membresías).
- Precio en pesos enteros, duración en días mayor que cero.
- Staff solo puede verlos.
- Auditoría y aislamiento.

### 4. Socios y membresías
- Crear, listar, ver detalle, editar, desactivar.
- Búsqueda por nombre, apellido, RUT o teléfono, y filtros básicos (activo, estado de cobranza).
- RUT validado y normalizado, duplicados controlados por gimnasio, teléfono normalizado, consentimientos con fecha.
- Asignar una membresía inicial al crear el socio (plan, fecha de inicio, vencimiento calculado).
- Vista `v_estado_socios` con el estado de cobranza calculado según `CLAUDE.md`, sección 9.
- Auditoría y aislamiento.

### 5. Panel admin
- Login con identidad COREXA, cambio de contraseña obligatorio, cierre de sesión y renovación de sesión transparente.
- Menú lateral COREXA Gym y encabezado con el nombre del gimnasio administrado.
- Dashboard inicial con datos reales disponibles (socios activos y por estado de cobranza). Sin indicadores inventados.
- Socios: listado con búsqueda y estado de cobranza (color + texto), formulario, detalle con membresía y vencimiento.
- Planes: listado y formulario.
- Usuarios: listado y formulario (solo admin).
- Superadmin: listado y alta de gimnasios.
- Navegación mobile-first, estados de carga, vacío y error, toasts y modales de confirmación.
- PWA básica: manifest con nombre "COREXA Gym", íconos desde el isotipo, color de tema `#101828`, instalable.

### 6. Tests
- Aislamiento multi-tenant para usuarios, planes, socios y membresías.
- Permisos por rol (staff no edita planes ni gestiona usuarios).
- Cálculo de estados de cobranza en todos los bordes (`d = dias_aviso`, `d = 0`, `d = −1`, `d = −dias_gracia`, `d = −(dias_gracia + 1)`).
- E2E: login, crear plan, crear socio, buscar socio.

## Criterios de aceptación
- [ ] La propuesta visual COREXA fue aprobada y las pantallas usan solo los tokens y componentes centralizados.
- [ ] El superadmin crea un gimnasio y su admin, que entra y cambia su contraseña.
- [ ] El admin crea staff, planes y socios desde el celular y desde el escritorio.
- [ ] La búsqueda encuentra por nombre, RUT (con o sin puntos) y teléfono.
- [ ] Los estados de cobranza son correctos en todos los casos borde.
- [ ] Ninguna pantalla muestra datos de otro gimnasio (demostrado por tests).
- [ ] Tests, CI, lint, typecheck y build pasan.
- [ ] README y "Estado del proyecto" actualizados.

No iniciar el Sprint 2 sin mi aprobación.
