# Día de cobro común para los gimnasios

Diseño del 2026-12-14, aprobado por el usuario: los gimnasios pagan su mensualidad a COREXA el mismo día del mes, el **25**, para que el dinero llegue antes del cobro de Render (el día 2). El primer pago es proporcional. Se construye antes de `2026-12-14-pedir-pro-design.md`, que usa este cálculo.

## Reglas

1. **Día de cobro de la plataforma:** un ajuste que edita el superadmin junto a los datos para transferir (`dia_cobro`, de 1 a 28, parte en 25). Es el valor por defecto al asignar un plan.
2. **Cada suscripción guarda su día de cobro** (`suscripciones.dia_cobro`, que ya existe). Se fija al asignar el plan (por defecto el de la plataforma, editable por gimnasio) y **un pago ya no lo cambia**. Hoy un pago atrasado lo mueve al día del pago: eso se elimina.
3. **Fecha de inicio:** al asignar un plan se pone desde cuándo usa COREXA (por defecto hoy). Columna nueva `suscripciones.inicio`, opcional para los gimnasios que ya existen.
4. **Desde dónde cuenta un pago (S):**
   - Al día (la vigencia o la prueba siguen vigentes en la fecha del pago): desde donde terminaba.
   - Atrasado: desde la fecha del pago. No se cobra el tiempo sin pagar (regla vigente).
   - Primer pago, sin prueba: desde `inicio` si existe y su primer tramo (hasta el siguiente día de cobro) aún no terminó antes de la fecha del pago; si no, desde la fecha del pago (no se cobra un período que ya pasó sin pagarse, ni se deja al gimnasio vencido tras pagar).
5. **Cuánto cubre y cuánto cuesta un pago de N meses:**
   - Si el día de S es el día de cobro: N meses completos, N × precio.
   - Si no: el primer "mes" es el tramo de S hasta el siguiente día de cobro (d días), que cuesta `precio × d / 30` redondeado al peso. Si d es menor que 7, ese tramo suma además un mes completo. Los otros N − 1 meses son completos.
   - La vigencia termina siempre en un día de cobro.
6. **Gimnasios existentes:** su día de cobro es el de su primer pago y no cambia solo. Si el superadmin se lo cambia a 25 en "Editar suscripción", el siguiente pago trae el tramo proporcional hasta el 25.
7. **El monto calculado se muestra:** al gimnasio en "Mi suscripción" ("Próximo pago: $X, cubre hasta dd-mm-aaaa") y al superadmin al registrar un pago (sigue pudiendo escribir otro monto).

## Ejemplos (precio $39.990, día de cobro 25)

| Caso | Paga | Cubre hasta |
| --- | --- | --- |
| Empieza el 15-12, paga 1 mes | $13.330 (10 días) | 25-12 |
| Empieza el 22-12, paga 1 mes | $43.989 (3 días + 1 mes) | 25-01 |
| Vigente hasta el 25-12, paga a tiempo 1 mes | $39.990 | 25-01 |
| Vigente hasta el 25-12, paga el 03-01 | $29.326 (22 días) | 25-01 |
| Empieza el 25-12, paga 2 meses | $79.980 | 25-02 |
| Prueba hasta el 20-12, paga a tiempo | $46.655 (5 días + 1 mes) | 25-01 |

## Fuera de alcance

Cobrar meses atrasados a los gimnasios, cambiar el día de cobro de todos a la vez, y boletas o facturas.
