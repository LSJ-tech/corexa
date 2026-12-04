# Planes por mes y visitas por semana — diseño

Fecha: 2026-11-29. Pedido por el dueño de Gimnasio Cosmos. Diseño con Opus. **Aprobado por el
usuario el 2026-11-29** ("ya hazlo así"). Cambia la regla de pagos de `CLAUDE.md` §9 solo para
los planes por meses.

## 1. Intención

Los planes de Cosmos (mensajes del 2026-11-29):

| Plan | Precio | Cómo queda |
| --- | --- | --- |
| Pase diario | $5.000 | 1 día |
| 2x semana | $25.000 | 1 mes, máximo 2 visitas por semana |
| 3x semana | $35.000 | 1 mes, máximo 3 visitas por semana |
| Full semana | $50.000 | 1 mes |
| Trimestral | $90.000 | 3 meses |
| Anual | $300.000 | 12 meses |

El dueño quiere que un plan mensual venza **el mismo día del mes siguiente** y que ese día se
mantenga aunque el socio pague atrasado. Las visitas de más solo se ven en un reporte.

## 2. Metas, no metas y anti-metas

**Metas**
- Duración del plan en días o en meses.
- Un "día de pago" por membresía que se respeta mes a mes.
- Máximo opcional de visitas por semana y el reporte "Excedieron su plan".

**No metas**
- Cobrar meses atrasados o registrar deuda acumulada (sigue la política de §9).
- Avisar o bloquear en la tablet o el cartel por visitas de más.
- Venta rápida del pase diario sin inscribir al socio (queda para la caja diaria).

**Anti-metas**
- Que un socio que empezó el 31 quede para siempre en el 28.
- Que pagar tarde regale días.
- Que un panel antiguo, mientras se despliega el nuevo, deje de poder registrar pagos.

## 3. Alternativas (elegidas por el usuario)

| Decisión | Opciones | Elegida |
| --- | --- | --- |
| Días 29 a 31 | A: queda en el 28 · **B: vuelve a su día** | **B** |
| Pago atrasado | **1: próxima fecha con su día** · 2: conservar el día sin perder tiempo · 3: reiniciar desde el pago | **1** |
| Visitas de más | Avisar en la tablet · Aviso al dueño · **Solo reporte** | **Solo reporte** |

## 4. Reglas (planes por meses)

`d` = día de pago de la membresía. Si el mes no tiene el día `d`, se usa su último día.

- **Alta y asignar plan:** `d` = día del inicio; vence `inicio + N meses` (con `d`).
  Ej.: inicio 31-01, mensual → vence 28-02 (`d` = 31).
- **Pago con el plan vigente** (hasta el mismo día del vencimiento): vencimiento anterior + N
  meses. Ej.: vence 28-02 → 31-03 → 30-04 → 31-05.
- **Pago atrasado** (vencido o moroso) — **reemplazado el 2026-12-04 por `2026-12-04-cuotas-atrasadas.md`: ahora el pago suma periodos al vencimiento y los meses atrasados se cobran; lo que sigue es la regla anterior**: la primera fecha con el día `d` **posterior** a la fecha de
  pago, más N − 1 meses. El día `d` no cambia.
  Ej. (`d` = 10): vence 10-01; paga 13-01 → 10-02; paga 10-02 → 10-03; paga 20-02 → 10-03.
  Trimestral, paga 20-02 → 10-05.
- **Importación:** `d` = día del vencimiento de la planilla; inicio = vencimiento − N meses.
- **Reactivar un congelamiento:** el vencimiento se corre los días congelados (como hoy) y `d`
  pasa a ser el día del nuevo vencimiento.
- **Anular un pago:** vuelve al vencimiento anterior; `d` no cambia (los pagos nunca lo cambian).
  Excepción: si a ese vencimiento no le corresponde `d` (el plan pasó de días a meses entre
  medio), `d` es el día de ese vencimiento.
- **Pasar un plan de días a meses:** cada membresía en curso toma como `d` el día de su
  vencimiento.
- **Pantalla sin recargar** (agregado en la revisión): registrar un pago de un plan por meses
  exige la fecha que se mostró; si falta o no coincide, no se registra nada y se pide recargar.

Los planes por días siguen exactamente como hoy.

## 5. Datos (migración nueva, solo agrega)

- `planes.duracion_meses` (smallint, nulo = plan por días, 1 a 120). Para que un panel antiguo
  siga funcionando, `duracion_dias` se mantiene y vale `30 × meses` en los planes por meses
  (CHECK). El cálculo nuevo nunca lo usa en esos planes.
- `planes.visitas_semana` (smallint, nulo = sin límite, 1 a 7).
- `membresias.dia_pago` (smallint 1 a 31). Se llena con el día del vencimiento actual de cada
  membresía. Es opcional (cambio al implementar): durante un despliegue la versión anterior
  inscribe sin él, y entonces vale el día del vencimiento. En planes por días sigue al
  vencimiento. La aplicación puede actualizarlo (permiso por columna).

## 6. Reporte "Excedieron su plan"

En Asistencia → Reportes, dentro del rango elegido: socios que vinieron más **días distintos** en
una semana (lunes a domingo, fecha de Chile) que el máximo del plan con que entraron. Muestra
socio, semana, días y máximo. Una semana cortada por el rango solo puede contar de menos, nunca
de más.

## 7. Restricciones

- Reglas de `CLAUDE.md` §6, §7 y §11; migración aplicable desde cero; `db:drift` sin diferencias.
- Pruebas unitarias del cálculo con todos los ejemplos de §4, incluidos febrero bisiesto y fin
  de año; integración de alta, pago, anulación, importación, congelamiento y reporte.
- Rama `planes-por-mes`; se publica con el OK del usuario.
