# Sprint 2

> Reglas generales en `CLAUDE.md`. Requiere el Sprint 1B aprobado.

## Objetivo

Que el gimnasio cargue sus socios desde su Excel actual y empiece a registrar pagos en la plataforma.

## Antes de implementar, presenta para aprobación
1. La política de importación: qué pasa con RUT duplicados dentro del archivo, con socios que ya existen (¿se omiten o se actualizan?) y con filas incompletas.
2. La estrategia de anulación de pagos con ejemplos (regla base en `CLAUDE.md`, sección 9).

## Etapas

### 1. Importación desde Excel
- SheetJS (u otra librería aprobada). Plantilla `.xlsx` descargable con columnas: RUT, nombre, apellido, teléfono, correo, plan, fecha de vencimiento, acepta WhatsApp, acepta correo.
- Validar extensión, tamaño máximo y estructura.
- Vista previa con filas correctas e incorrectas (RUT inválido, teléfono inválido, campos obligatorios, plan inexistente, duplicados en el archivo, socios ya existentes).
- Confirmación explícita antes de guardar; guardado en una sola transacción; nada se inserta parcialmente sin que el usuario lo sepa.
- Registro en `importaciones` y auditoría.
- Solo admin.

### 2. Pagos
- Agregar las tablas `pagos` con `vencimiento_anterior` y `vencimiento_nuevo`.
- Registrar pago completo: buscar socio, ver plan, vencimiento y monto de referencia, elegir medio, fecha y referencia opcional, confirmar.
- Extensión del vencimiento según `CLAUDE.md`, sección 9, en una transacción con auditoría.
- Historial de pagos del socio.
- Anulación solo por admin, con motivo, según la estrategia aprobada.
- Sin pagos parciales.

### 3. Estado de socios ampliado
- Listado con: socio, RUT, teléfono, plan, vencimiento, estado de membresía, estado de cobranza, días restantes o de atraso y "renovación pendiente" (precio vigente del plan).

### 4. WhatsApp manual
- Botón "Enviar por WhatsApp" en socios vencidos y morosos, según `CLAUDE.md`, sección 13.
- Usa los textos de las plantillas `plan_vencido` y `recordatorio_moroso`.

### 5. Tests
- Importación: archivos válidos, inválidos, duplicados, socios existentes, archivo demasiado grande.
- Pagos: extensión en cada estado, transaccionalidad, anulación (último pago, intento de anular uno anterior, permisos).
- Aislamiento multi-tenant de pagos e importaciones (el gimnasio A no puede crear ni anular pagos del B).
- Staff no puede anular pagos ni importar.
- E2E: importar Excel, registrar pago, ver vencimiento actualizado.

## Criterios de aceptación
- [ ] El Excel se previsualiza y los errores se explican fila por fila.
- [ ] La importación es consistente: todo o nada, según lo confirmado.
- [ ] Los pagos extienden el vencimiento correctamente en todos los estados.
- [ ] Las anulaciones restauran el vencimiento y quedan auditadas.
- [ ] El botón de WhatsApp abre el mensaje correcto con el número normalizado.
- [ ] Tests, CI, lint, typecheck y build pasan.
- [ ] README y "Estado del proyecto" actualizados.

No iniciar el Sprint 3 sin mi aprobación.
