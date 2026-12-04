# Meses atrasados que se cobran (cuotas) — diseño

Fecha: 2026-12-04. Pedido por el dueño de Gimnasio Cosmos. **Aprobado por el usuario el
2026-12-04** ("vamos con el A", con autorización para publicar en producción). Cambia la regla
de pagos de `CLAUDE.md` §9 y la de "pago atrasado" de `2026-11-29-planes-por-mes-design.md` §4.

## 1. Intención

Hay socios que deben tres meses y siguen entrenando. Hoy el sistema los perdona sin avisar: al
pagar atrasado, el plan cuenta desde la fecha del pago y los meses no pagados desaparecen.

Lo que dijo el dueño (traído por el usuario):
- Se cobra todo lo atrasado, los meses completos, siempre en orden (del más antiguo al más nuevo).
- Los socios con precio especial lo pierden cuando pasan a **moroso** (pasados los días de
  gracia). Ese precio lo carga el administrador a mano en la ficha, y solo el administrador
  vuelve a asignarlo.

## 2. Metas, no metas y anti-metas

**Metas**
- Ver cuántos meses debe un socio y cuánto es, como dato real.
- Cobrarlos al registrar el pago: elegir cuántos meses se pagan (uno, varios o todos).
- Quitar el precio especial al moroso que paga, con auditoría.

**No metas**
- Perdonar un mes o pagar en desorden (el dueño dijo que siempre es en orden). Si algún día
  hace falta, se agrega una tabla de cuotas encima de esto.
- Pagar meses por adelantado (para eso están los planes trimestral y anual).
- Planes por días (como el pase diario): siguen exactamente como hoy.
- Historial de cuotas mes por mes (se ve el historial de pagos, con el rango que cubre cada uno).

**Anti-metas**
- Que un socio que se fue hace un año y vuelve deba todos los meses sin remedio: el
  administrador lo da de baja y, si vuelve, parte de cero desde la fecha de pago.
- Que un panel antiguo, mientras se despliega el nuevo, cobre con la regla vieja.

## 3. Alternativas (elegida por el usuario: A)

- **A. Calendario sobre los pagos que ya existen (elegida).** Sin tabla nueva. Cada pago cubre
  uno o más meses seguidos y parte del vencimiento anterior.
- B. Tabla real de cuotas (pendiente, pagada, condonada): permite perdonar o pagar en desorden;
  mucho más trabajo; descartada porque siempre es en orden.
- C. Solo mostrar una estimación de la deuda: no cambia los pagos; descartada.

## 4. Reglas (planes por meses)

`V` = vencimiento actual, `d` = día de pago de la membresía, `N` = meses del plan. El plan vale
hasta el final del día `V`. Se llama **periodo** a cada tramo de `N` meses.

- **Periodos adeudados** `n` = cuántos periodos ya empezaron sin pagarse: la cantidad de `k ≥ 0`
  con `V + k·N meses` (con el día `d`) **anterior a hoy**. Si `V` es hoy o futuro, `n = 0`.
  Ej.: mensual, vence 10-09, hoy 04-12 → 10-09, 10-10 y 10-11 son anteriores a hoy → `n = 3`.
  Ej.: mensual, vence 03-12, hoy 04-12 → `n = 1`.
- **Pagar `p` periodos** (`1 ≤ p ≤ max(1, n)`): el nuevo vencimiento es `V + p·N meses` (con el
  día `d`). **Siempre cuenta desde el vencimiento, nunca desde la fecha del pago.**
  - Con `p = n`, el socio queda al día (el nuevo vencimiento es hoy o posterior).
  - Con `p < n`, queda atrasado por el resto: un pago parcial funciona solo.
  - Sin atraso (`n = 0`), `p` es 1: es el pago normal de siempre.
- **Precio de cada periodo:** si el socio está **moroso**, el precio normal del plan (pierde el
  especial). En cualquier otro estado, su precio especial o el del plan. El monto sugerido es
  `p ×` ese precio; quien registra puede cambiarlo, como hoy (la API no lo impone).
- **Precio especial:** al registrar el pago de un socio **moroso** que lo tiene, se quita
  (`precio_especial` y su motivo quedan nulos) y la auditoría guarda el valor anterior. Después
  del pago el administrador puede volver a asignarlo a mano. Anular el pago **no** lo restituye
  (el socio vuelve a ser moroso, que es cuando se pierde).
- **Estado de cobranza:** sin cambios (se calcula del vencimiento).
- **Anulación:** sin cambios (solo el último pago válido; el vencimiento vuelve al anterior).
- **Planes por días:** sin cambios en el pago. Su "renovación pendiente" sigue siendo un
  periodo (1 si está vencido o moroso), como hoy. Si es moroso paga el precio normal (nuevo).
- **Congelada:** no tiene periodos adeudados; no se registran pagos (como hoy).

## 5. Qué cambia en pantalla

- **Registrar pago:** muestra "Debe N meses: $X" y un selector de cuántos meses paga; el
  monto sugerido y el nuevo vencimiento se recalculan con esa cantidad.
- **Ficha:** "Debe N meses: $X" en vez de "Renovación pendiente" cuando son más de uno.
- **Morosos:** por socio, los meses y el total que debe; los totales por tramo suman esas
  deudas. Inicio ("Por cobrar", renovaciones pendientes y montos por estado): mismas sumas.
- **Historial de pagos:** sin cambios de estructura.

## 6. Datos y seguridad

- **Sin migración.** Todo se calcula con `vencimiento`, `dia_pago`, la duración del plan y el
  precio, que ya existen. Una función única en `packages/shared` (`deudaDeMembresia`) la usan
  la API y el panel.
- `POST /v1/socios/:id/pagos` recibe `periodos` (opcional, por defecto 1). La API valida
  `1 ≤ periodos ≤ max(1, n)` (calculado con la fecha de hoy en Chile y la fila bloqueada), y en
  planes por meses sigue exigiendo `vencimientoEsperado`: si la pantalla vio otra fecha, no se
  registra nada.
- El pago, el cambio de vencimiento, la quita del precio especial y la auditoría ocurren en una
  sola transacción con la membresía bloqueada (`FOR UPDATE`), como hoy. El aislamiento por
  gimnasio no cambia (no hay tablas ni consultas nuevas fuera del contexto).
- **Compatibilidad durante el despliegue:** la API sale primero. Un panel antiguo calcula el
  vencimiento con la regla vieja; la API lo rechaza (pide recargar) en vez de cobrar mal.
- Auditoría: `pago.registrar` guarda `periodos` y, si cambió, `precioEspecial: {antes, despues}`.

## 7. Pruebas

- Unitarias (`packages/shared`): `periodosAdeudados` (borde del día de vencimiento, 3 meses,
  fin de mes, año bisiesto), `calcularNuevoVencimiento` con `periodos`, `deudaDeMembresia`.
- Integración (PostgreSQL real): pago de 1, 2 y 3 meses de un moroso; quita del precio especial
  solo al moroso; pago normal sin atraso intacto; `periodos` fuera de rango; fecha esperada
  distinta; anulación de un pago de varios meses; Morosos y Por cobrar con deuda real.
- E2E: registrar el pago de varios meses de un moroso desde la ficha.

## 8. Qué queda para después

- Historial por cuota y "perdonar un mes" (tabla de cuotas), si el dueño lo pide.
- Aviso al socio con el monto adeudado (hoy los mensajes no llevan montos).
- Alerta de socios que llevan muchos meses sin pagar y siguen entrando (ya existe la alerta
  `con_deuda` de asistencia).
