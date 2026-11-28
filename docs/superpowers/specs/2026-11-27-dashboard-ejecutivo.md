# Dashboard ejecutivo: fórmulas de los indicadores

Boceto aprobado por el usuario el 2026-11-27. Fechas en `America/Santiago`. "Hoy" es `hoyEnChile()`.
Todo se calcula por gimnasio con RLS; nunca se guarda.

| Indicador | Fórmula | Quién |
|---|---|---|
| Ingresos del mes | Suma de `pagos.monto` con `anulado = false` y `fecha_pago` entre el día 1 del mes y hoy | Solo admin |
| Mismo período anterior | Igual, entre el día 1 del mes anterior y el mismo día (recortado al largo de ese mes) | Solo admin |
| Variación | `(actual − anterior) / anterior`, en %, con un decimal. Si el anterior es 0, no se muestra | Solo admin |
| Ingresos de 6 meses | Suma por mes calendario de los últimos 6, incluido el actual (parcial) | Solo admin |
| Pagos por medio | Suma del mes actual por `medio` | Solo admin |
| Socios activos / inactivos | `socios.activo` | Admin y staff |
| Nuevos este mes | Socios cuya `fecha_ingreso` (desde cuándo son socios) cae en el mes actual. Sin fecha no cuentan (cambio aprobado el 2026-11-28) | Admin y staff |
| Estado de cobranza | Socios activos por `v_estado_socios.estado_cobranza` | Admin y staff |
| Renovaciones pendientes | Socios activos `vencido` o `moroso`: cantidad y suma del precio vigente de su plan. No es deuda acumulada (CLAUDE.md §9) | Admin y staff |
| Vencen en 7 días | Socios activos con membresía activa y `0 ≤ días_para_vencer ≤ 7`: cantidad, suma del precio y los 5 primeros | Admin y staff |
| Alerta: morosos antiguos | Morosos con más de 30 días de atraso | Admin y staff |
| Alerta: avisos fallidos | `recordatorios` en estado `fallido` creados en los últimos 7 días | Admin y staff |

La asistencia queda fuera hasta que exista su registro. El gráfico solo cuenta pagos registrados en
COREXA.
