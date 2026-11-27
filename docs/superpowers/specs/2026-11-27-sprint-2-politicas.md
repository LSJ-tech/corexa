# Sprint 2: política de importación y estrategia de anulación de pagos

Fecha: 2026-11-27. Estado: **aprobada por el usuario el 2026-11-27** (exigida por `docs/sprints/sprint-2.md`): socios existentes se omiten, con errores se importan solo las filas válidas, estrategia de anulación aprobada.

## 1. Librería para Excel

- **Propuesta:** `read-excel-file` (lectura en la API) y `write-excel-file` (plantilla descargable).
  Están en npm, tienen mantenimiento activo (9.3.20 del 2026-11-19 y 4.1.1) y dependen solo de
  `fflate`, `saxen`, `unzipper-esm` y `worker-f`.
- **Descartada: SheetJS (`xlsx`).** La versión de npm (0.18.5) está abandonada y tiene
  CVE-2023-30533 (prototype pollution) y CVE-2024-22363 (ReDoS). Las versiones corregidas solo se
  publican en el CDN de SheetJS, fuera de npm.
- El archivo se lee en la API, no en el navegador. La API es la única que decide qué es válido.

## 2. Política de importación

**El archivo:**
- Solo `.xlsx`, de hasta 2 MB y 2.000 filas. Se lee la primera hoja.
- La primera fila debe tener los encabezados de la plantilla: RUT, nombre, apellido, teléfono, correo,
  plan, fecha de vencimiento, acepta WhatsApp y acepta correo. Se aceptan en cualquier orden, sin
  distinguir mayúsculas ni tildes. Si falta una columna o sobra una desconocida, se rechaza el archivo
  completo con un mensaje claro.
- Las filas completamente vacías se ignoran.

**Cada fila:**

| Campo | Regla |
|---|---|
| RUT | Obligatorio. Se acepta en cualquier formato válido y se guarda como `12345678-5`. |
| Nombre, apellido | Obligatorios, de 2 a 80 caracteres. |
| Teléfono | Obligatorio. Número chileno válido, normalizado igual que en el alta manual. |
| Correo | Opcional. Si viene, debe ser válido. |
| Plan | Obligatorio. Debe coincidir con un plan **activo** del gimnasio, por nombre, sin distinguir mayúsculas ni espacios extra. |
| Fecha de vencimiento | Obligatoria. Celda de fecha de Excel o texto `dd-mm-aaaa`. Puede estar en el pasado (socios vencidos o morosos). |
| Acepta WhatsApp, acepta correo | "Sí" o "No". **Vacío cuenta como "No"**: el consentimiento nunca se presume (Ley 21.719). "Sí" en WhatsApp exige un celular, y "Sí" en correo exige un correo. |

**Casos especiales:**
- **RUT repetido dentro del archivo:** todas las filas con ese RUT quedan con error ("RUT repetido en
  las filas 4 y 9"). No se adivina cuál es la correcta.
- **Socio que ya existe en el gimnasio** (activo o no, mismo RUT): **se omite y no se modifica**. Aparece
  en la vista previa como "Ya existe, se omite". Los datos ya registrados en la plataforma no se pisan
  con los del Excel; para corregirlos se edita la ficha.
- **Filas incompletas o con errores:** no se importan. La vista previa explica cada error por fila y
  columna.

**Confirmar y guardar:**
- La vista previa muestra tres grupos: filas que se importarán, filas con error y socios que ya existen.
- El botón dice exactamente qué pasará, por ejemplo "Importar 45 socios (3 filas con error no se
  importarán)". Si no hay ninguna fila válida, no se puede confirmar.
- Al confirmar, la API vuelve a leer y validar el archivo. Todas las filas válidas se guardan en
  **una sola transacción**: si algo falla al guardar (por ejemplo, alguien creó ese RUT mientras tanto),
  no se guarda nada y se avisa.
- Si lo que se importaría ya no coincide con la vista previa (cambian las cantidades de filas válidas,
  con error o existentes), no se guarda nada y se pide revisar el archivo de nuevo.
- Por cada socio se crea su membresía: plan del Excel, vencimiento del Excel e inicio = vencimiento
  menos la duración del plan. **No se crean pagos**: el historial de pagos parte desde la plataforma.
- Se registra la importación (archivo, filas importadas, filas con error y el detalle de errores) y su
  auditoría. Solo el administrador puede importar.

## 3. Pagos (reglas de registro que aplican la sección 9 del CLAUDE.md)

- **Monto:** viene prellenado con el precio vigente del plan y se puede editar (descuentos), siempre
  mayor que 0. No cambia la extensión: todo pago es completo.
- **Fecha del pago:** por defecto hoy. Puede ser de hasta 7 días atrás (pagos que se olvidó registrar),
  nunca futura ni anterior al último pago válido.
- **El estado se evalúa en la fecha del pago:** si en esa fecha el plan seguía vigente
  (`fecha_pago ≤ vencimiento`), el nuevo vencimiento es el anterior más la duración. Si no, es la
  fecha del pago más la duración.
- Medio de pago: efectivo, transferencia, tarjeta o link; referencia opcional.
- **Aviso de pago con la misma fecha** (aprobado por el usuario el 2026-11-27): si el socio ya tiene
  un pago no anulado con la misma fecha de pago, en cualquiera de sus membresías, no se registra nada
  y se avisa: "Ya hay un pago de $25.000 con fecha 05-12-2026. Si es otro pago distinto, confirma
  para registrarlo." (monto del pago existente). Quien registra puede confirmar y registrarlo igual;
  la auditoría lo anota.

## 4. Estrategia de anulación de pagos

**Reglas:**
- Solo el administrador puede anular, con un motivo obligatorio (5 a 300 caracteres). El pago queda
  marcado como anulado y nunca se borra.
- Solo se puede anular el **último pago válido** de la membresía. Al anularlo, el vencimiento vuelve
  a `vencimiento_anterior`.
- **Resguardo:** solo se anula si el vencimiento actual de la membresía es igual al
  `vencimiento_nuevo` de ese pago. Si algo lo cambió después, se rechaza con una explicación en vez de
  dejar un vencimiento inconsistente.
- Todo ocurre en una transacción, con auditoría del antes y el después.

**Ejemplos** (plan mensual de 30 días, $25.000):

1. **Pago adelantado.** Vence el 10-12; paga el 05-12, con el plan vigente: el nuevo vencimiento es
   09-01. Al anularlo vuelve a 10-12, y el estado se recalcula según la fecha de hoy.
2. **Pago atrasado.** Venció el 01-12; paga el 05-12 (vencido): el nuevo vencimiento es 04-01, porque
   cuenta desde el pago. Al anularlo vuelve a 01-12, y el socio queda otra vez vencido o moroso según
   la fecha de hoy.
3. **Dos pagos seguidos.** Pago A, del 05-12 (10-12 → 09-01), y pago B, del 06-12 (09-01 → 08-02).
   - Anular A primero → **rechazado**: "Primero anula el pago del 06-12, que es posterior".
   - Anular B → el vencimiento vuelve a 09-01. Después se puede anular A → vuelve a 10-12.
4. **Un pago ya anulado** no se puede anular otra vez ni "des-anular". Si fue un error, se registra
   un pago nuevo.

**Pendiente para el Sprint 3:** si ya se había enviado el aviso de "pago recibido", la anulación no
envía nada. Al volver el vencimiento anterior, el ciclo de cobranza se reabre y los avisos de ese
vencimiento siguen su curso, sin repetir los que ya se enviaron.
