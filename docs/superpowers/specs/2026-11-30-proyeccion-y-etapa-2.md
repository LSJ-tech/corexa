# Proyección del mes y etapa 2 del rediseño

Fecha: 2026-11-30. Pedido y **aprobado por el usuario** ("ya hazlo y aplica tambien la etapa 2,
tienes todo mi aprovacion, subirlo y despues apagar").

## Intención

Que el administrador sepa cuánto debería entrar en el mes, y completar lo que quedó fuera de la
etapa 1 del rediseño porque requería datos nuevos.

## Proyección del mes (solo con `reportes.ver`)

Es una **estimación**, siempre rotulada así y separada del dinero que ya entró (regla de
`docs/actualizacion.md`: no confundir ingresos reales con ventas potenciales).

- **Cobrado:** pagos no anulados del mes (ya existía).
- **Falta por vencer:** socios activos con membresía activa que vencen **desde hoy hasta fin de
  mes**, cada uno con su precio especial o el de su plan.
- **Esperado del mes:** cobrado + falta por vencer.
- **Atrasado por recuperar:** vencidos y morosos ("Renovaciones pendientes"). **Aparte**: puede
  que nunca se pague.
- Quedan fuera: congelados, inactivos y planes de menos de 28 días (pase diario).
- No hay proyección del mes siguiente: antes de que renueven los de este mes saldría casi en
  cero y engañaría.
- Una persona cuenta una sola vez, aunque deba más de un periodo (no hay deuda acumulada, §9).

## Etapa 2

- **Inicio:** pestañas Todos, Por vencer, Vencidos y Morosos con cantidad y monto; una sola lista
  ordenada por urgencia (primero lo que vence hoy; los atrasados, del más reciente al más
  antiguo), con WhatsApp en vencidos y morosos que lo autorizaron (misma regla de siempre).
- **Socios:** filtro por plan y días que vino esta semana contra el máximo de su plan.
- **Ficha:** gráfico de días por semana de las últimas 8 semanas.
- **Morosos:** filtros por atraso (hasta 15, 16 a 30, más de 30 días) con cantidad y monto.
- **Menú:** cantidad de morosos.

## Alternativas

- Calcular en el panel con las listas existentes: descartada, las listas son paginadas y el total
  saldría mal.
- **Calcular en la API y enviar al panel:** elegida.

## Restricciones

- Sin cambios en la base de datos. Todo pasa por RLS; las cifras de dinero del mes solo van a
  quien tiene `reportes.ver`.
- Los campos nuevos de respuestas existentes son opcionales: durante el despliegue, panel y API
  pueden tener versiones distintas.
- Se publica primero la API y después el panel.

## No metas

- Proyectar según la historia de renovaciones (más adelante, con datos).
- Bloquear o avisar por visitas de más.
