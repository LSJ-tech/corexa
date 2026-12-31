# Asistencia por plan — diseño (2026-12-30)

Estado: **aprobado por el usuario el 2026-12-30.** Pedido por el dueño de Cosmos: "informe de asistencia por planes".

## 1. Para qué

Hoy COREXA muestra cuánta gente viene, a qué hora y quién dejó de venir, pero no **de qué plan** es. El dueño no puede saber qué planes se usan mucho, cuáles se pagan y no se usan, ni a quién ofrecerle otro.

**Sirve si** el dueño elige unas fechas y ve, plan por plan, cuántos ingresos hubo, cuántas personas distintas vinieron y cuánto viene cada una.

**No es:** un control de acceso por plan (eso ya lo hacen las visitas por semana) ni una ganancia por plan (lo cobrado por plan ya está en Reportes).

**Fallaría si**, al ordenar los planes de un gimnasio, los ingresos antiguos pasaran a contarse en el plan nuevo.

## 2. El punto que decide el diseño

Un ingreso guarda la membresía, no el plan. Como "Cambiar plan" edita la misma membresía, al mover a un socio de plan **todos sus ingresos anteriores cambiarían de plan en el informe**.

| | Qué es | A favor | En contra |
| --- | --- | --- | --- |
| **A (recomendado)** | Cada ingreso guarda el plan de ese momento | El pasado queda fijo aunque se cambien planes | Una columna nueva |
| B | Usar el plan que la membresía tiene hoy | Sin migración | El informe de un mes ya cerrado cambia solo |
| C | Reconstruirlo desde la auditoría | Sin columna | Lento y frágil; la bitácora se borra a los 2 años |

**Conviene publicarlo antes de ordenar los planes de Cosmos.** Al publicarse, los ingresos ya guardados quedan con el plan que cada socio tiene ese día. Si los planes se ordenan antes, esa información se pierde.

## 3. Lo que se ve

**Asistencia → Reportes**, con las fechas que ya se eligen ahí:

```
Asistencia por plan                        1 al 31 de enero

Plan            Ingresos   Personas   Visitas por persona   No vinieron
Mensual            412        38             10,8                4
3 veces x semana   186        21              8,9                2
Pareja              64         8              8,0                6
Sin plan             5         3              1,7                –
```

- **Personas:** distintas que entraron al menos una vez.
- **Visitas por persona:** ingresos divididos por esas personas, con un decimal.
- **No vinieron:** socios activos que hoy tienen ese plan y no entraron en esas fechas. Es un dato de hoy, y la tabla lo dice.
- Ordenada por ingresos, de mayor a menor. Un plan sin ingresos aparece si alguien lo tiene hoy.
- En el celular, cada plan es una tarjeta con las mismas cuatro cifras.

**En los Excel**
- El de asistencia suma la columna **Plan**, al final para no mover las que ya usan.
- El informe del mes suma la tabla **Asistencia por plan** en su hoja Asistencia.

**Reportes** (el tablero del mes) suma el gráfico "Ingresos por plan", junto a "Cobrado por plan": permite ver de una mirada un plan que se paga y no se usa.

## 4. Reglas

- Un ingreso cuenta en el plan que el socio tenía **al entrar**. Si cambió de plan a mitad de mes, sus ingresos se reparten entre los dos y la persona cuenta en ambos.
- "Sin plan" es quien entró sin ningún plan asignado. Quien debe sigue contando en el suyo.
- Los ingresos anulados no cuentan, como en todo el resto.
- "Excedieron su plan" pasa a usar también el plan del momento. Hoy tiene el mismo problema.
- Quien cambia el nombre de un plan ve el nombre nuevo en todos los meses: es el mismo plan.
- Permiso `reportes.ver`: administrador y staff. El entrenador no lo ve, como hoy.

## 5. Datos y API

- Migración: `asistencias.plan_id`, opcional, con llave compuesta `(gimnasio_id, plan_id)` a `planes`. Llena una sola vez los ingresos existentes con el plan actual de su membresía.
- `registrarIngreso` es el único lugar que crea ingresos (tablet, cartel y recepción): ahí se guarda el plan.
- Mientras se publica, un ingreso creado por la versión anterior queda sin plan. El informe usa entonces el de su membresía.
- `reporteDeAsistencia` agrega `porPlan`. Lo usan la pantalla, el informe del mes y el tablero: los tres muestran lo mismo.
- Un plan con ingresos ya no se puede eliminar, solo desactivar. La base lo impide sin cambios en `eliminar_plan_sin_membresias`.
- Sin permisos, variables ni dependencias nuevas. Aislamiento por RLS, como hoy.

## 6. Pruebas

- Cambiar de plan entre dos ingresos: cada uno queda en el suyo, y el informe de un mes pasado no cambia.
- Sin plan, anulados, inactivos, dos personas en el mismo plan, plan sin ingresos, rango sin ingresos.
- La suma de los ingresos por plan es igual al total del rango.
- Migración sobre ingresos con y sin membresía.
- "Excedieron su plan" con un plan cambiado.
- Aislamiento entre gimnasios y rol entrenador (403).
- Los dos Excel abren sin pedir reparar. E2E en escritorio y celular.

## 7. Fuera de este diseño

- Asistencia por clase o por profesor: no hay clases en COREXA.
- Comparar un plan con el mes anterior.

## 8. Decisiones confirmadas (2026-12-30)

1. Las cuatro cifras de la tabla.
2. Se publica **antes** de ordenar los planes de Cosmos.

## 9. Precisiones de lo construido

1. "No vinieron" cuenta también a quien tiene el plan congelado, igual que "Dejaron de venir". Quien cambió de plan y vino con el anterior no cuenta como ausente.
2. En el Excel del mes la columna se llama "No vinieron (a hoy)". En pantalla lo dice la nota bajo la tabla.
3. "Ingresos por plan" va en la sección de asistencia del tablero, a todo el ancho, y muestra solo los planes con ingresos. Las otras tres cifras quedan en Asistencia y en el Excel.
4. En un rango sin ingresos la tabla lo dice y muestra igual cuántos socios no vinieron de cada plan.
5. Si alguien cambió a mitad de semana entre planes con distinto máximo de visitas, "Excedieron su plan" puede mostrar dos filas de esa semana, una por máximo.
6. Los ingresos que registre la versión anterior mientras se publica quedan sin plan propio y siguen al de su membresía. Conviene publicar con el gimnasio cerrado.
