# Congelar a un moroso y cambiar el vencimiento — diseño (2026-12-30)

Estado: **aprobado por el usuario el 2026-12-30.** Pedido por el dueño de Cosmos. Cambia la política de deuda de la §9 de `CLAUDE.md` (ver §7).

## 1. Para qué

Una socia avisó que en diciembre no iría. Nadie la congeló a tiempo y hoy aparece morosa, con un mes que no corresponde cobrarle. COREXA no deja arreglarlo:

- **Congelar** solo funciona con quien está al día o por vencer.
- **El vencimiento** no se puede corregir si la persona ya tiene pagos.
- La única salida sería anotar un pago que nunca existió, y eso ensucia lo cobrado del mes.

**Sirve si** recepción lo pide, el administrador lo aprueba desde su celular y la persona sale de Morosos sin inventar un pago, con el motivo y los nombres a la vista.

**No es:** una forma de perdonar deudas en silencio.

**Fallaría si** alguien pudiera borrar la deuda de un conocido sin que quedara a la vista.

## 2. Caminos

| | Qué es | A favor | En contra |
| --- | --- | --- | --- |
| **A (recomendado)** | "Congelar" acepta a vencidos y morosos y ofrece los meses ya pasados; aparte, "Cambiar vencimiento" | Cada caso se dice por su nombre y el motivo queda claro | Dos acciones en la ficha |
| B | Solo "Cambiar vencimiento" | Lo más simple | Recepción tiene que calcular la fecha a mano, y no se distingue una pausa de una corrección |
| C | Un pago de $0 | Sin cambios | Cuenta como pago en los informes y manda "recibimos tu pago" |

## 3. Congelar a quien debe

En la ficha, **Congelar membresía** también aparece para vencidos y morosos:

```
Congelar la membresía de Ana Ejemplo
Venció el 30-11-2026 · debe 1 mes: $30.000

(•) Ya volvió, o vuelve pronto: no cobrar meses que no vino
      [x] 30-11 al 30-12
( ) Todavía no vuelve: dejarla congelada desde  [ 30-11-2026 ]

Motivo  [ Avisó que en diciembre no vendría ]

Quedará: vence el 30-12-2026 · por vencer · no debe meses atrasados
[ Volver ]  [ Congelar ]        (staff y entrenador: [ Pedir aprobación ])
```

- **"No cobrar meses que no vino"** muestra los meses que debe, del más antiguo al más nuevo. Se marcan desde el más antiguo. El vencimiento avanza esa cantidad de meses y **conserva su día de pago**. La membresía sigue activa.
- **"Todavía no vuelve"** es el congelamiento de hoy, pero con fecha pasada. Sale de Morosos al momento y no recibe avisos. Al reactivarla, el vencimiento se corre los días congelados.
- En un plan por días no hay meses que marcar: se elige desde y hasta, y el vencimiento avanza esos días.
- **Si vino en esas fechas, avisa antes de guardar:** "Registra 3 ingresos entre el 30-11 y el 30-12". Se puede seguir, y queda anotado.
- Si tiene precio especial lo conserva: al dejar de estar morosa ya no lo pierde.

## 4. Cambiar el vencimiento

En la ficha, junto a "Cambiar plan":

```
Cambiar vencimiento
Hoy vence el      30-11-2026
Nuevo vencimiento [ 15-01-2027 ]
Motivo            [ Se le compensó el cierre de septiembre ]

Quedará al día hasta el 15-01-2027. Se dejan de cobrar 46 días.
[ Volver ]  [ Cambiar ]
```

- Sirve en los dos sentidos. Hacia atrás dice cuánto pasará a deber.
- La fecha nueva no puede ser anterior al inicio del plan ni más de 12 meses después de hoy.
- El día de pago pasa a ser el de la fecha nueva.
- Congelada: primero se reactiva.
- Si la fecha cambió en otra pantalla mientras tanto, no guarda y pide revisar, como "Cambiar plan".

## 5. Quién puede y cómo se controla

- **Lo decide solo un administrador** (indicado por el usuario el 2026-12-30). Vale para congelar a un vencido o moroso, no cobrar meses y cambiar el vencimiento. Si cambiar la fecha quedara fuera, serviría para saltarse la aprobación.
- **El staff y el entrenador lo piden** desde la misma ventana: el botón dice "Pedir aprobación". Llega a **Solicitudes**, con aviso al celular o correo, solo a los administradores.
- **Hasta que se apruebe no cambia nada:** la persona sigue morosa y la ficha dice "Esperando aprobación: no cobrar del 30-11 al 30-12". El administrador ve el motivo, lo que se dejaría de cobrar y si hubo ingresos en esas fechas.
- Si mientras espera se registra un pago o cambia el vencimiento, la solicitud queda "Ya no se pudo aplicar", como las demás.
- **Congelar a quien está al día no cambia:** administrador y staff directo, y el entrenador lo pide.
- **Motivo obligatorio**, siempre.
- La ficha muestra una línea por cada cambio: "30-12-2026 · No se cobró del 30-11 al 30-12 · Avisó que en diciembre no vendría · lo pidió María Ejemplo, lo aprobó Pedro Ejemplo".
- **El informe del mes suma la hoja "Vencimientos cambiados"**: socio, fecha anterior, fecha nueva, motivo, quién lo pidió, quién lo aprobó y si tenía ingresos en esas fechas. Así el dueño revisa en un solo lugar todo lo que se dejó de cobrar.

## 6. Efectos

- **Deuda, Morosos, Inicio y proyección** se calculan del vencimiento: se corrigen solos.
- **Pagos:** no se crea ni se toca ninguno. Lo cobrado del mes no cambia.
- **Anular un pago anterior:** la API ya lo impide si el vencimiento cambió después. Para anularlo, primero se vuelve a poner la fecha que dejó ese pago.
- **Avisos:** con el vencimiento nuevo parte otro ciclo. El límite de cobranza entre vencimientos sigue valiendo. Los avisos pendientes del anterior no salen.
- **Cobro automático:** Mercado Pago no mueve la fecha del próximo cargo, así que se cancela y el socio recibe el correo para inscribirse otra vez, como hoy al congelar o corregir el inicio. La ventana lo advierte antes de guardar.
- **Ingreso con bloqueo encendido:** quien queda al día entra de inmediato. Quien queda congelado, no, como hoy.

## 7. Cambio a las reglas (§9 de CLAUDE.md)

Hoy dice: "no se perdonan meses ni se pagan en desorden". Se propone agregar:

> Con la aprobación de un administrador se pueden dejar sin cobrar los meses en que el socio no vino, o corregir su vencimiento, siempre con motivo, auditado y visible en el informe del mes. Los meses que se cobran se siguen pagando en orden.

Es una regla de negocio: el usuario aprobó este cambio el 2026-12-30, junto con el diseño.

## 8. Datos y API

- Tabla `ajustes_vencimiento`: gimnasio, membresía, tipo (`meses_no_cobrados`, `reactivacion`, `correccion`), vencimiento antes y después, desde, hasta, ingresos en esas fechas, motivo, quién lo pidió, quién lo aprobó y cuándo. Solo insertar y leer. RLS como las demás.
- `POST /v1/socios/:id/congelar` acepta vencidos y morosos en su forma actual, y una forma nueva con `meses` (o `desde` y `hasta`). `PUT /v1/socios/:id/vencimiento` para la corrección. Las dos reciben el vencimiento que mostró la pantalla.
- El cálculo va en `packages/shared`, para que la pantalla y la API den lo mismo.
- Bloqueo de la fila de la membresía, como en pagos: un pago y un cambio a la vez no se cruzan.
- Al eliminar los datos de un socio, el motivo se borra igual que los otros textos libres.
- **Permiso nuevo `membresias.ajustar_vencimiento`, solo del administrador.** Las rutas lo exigen en la API, no solo en la pantalla.
- Solicitudes: dos tipos nuevos, `congelar_con_deuda` y `cambiar_vencimiento`. Hoy el staff resuelve todas y no puede crear ninguna: estos dos tipos los puede crear y no los puede resolver. Quien no los resuelve los ve en la bandeja sin botones.
- Sin variables ni dependencias nuevas.

## 9. Pruebas

- Debe 1, 2 y 3 meses; no cobrar 1, algunos y todos; día de pago 31; plan por días.
- Congelar con fecha pasada a un moroso y reactivar el mismo día y semanas después.
- Con ingresos en las fechas; con precio especial; con cobro automático; con avisos pendientes.
- Cambiar el vencimiento hacia adelante, hacia atrás, fuera de rango y con otra pantalla abierta.
- Anular el pago anterior: se rechaza, y funciona tras devolver la fecha.
- A la vez que un pago. Otro gimnasio, socio eliminado.
- El staff no puede hacerlo directo ni aprobarlo, tampoco llamando a la API; sí pedirlo. El entrenador, igual. Congelar a quien está al día sigue como hoy.
- Pedir, pagar y aprobar después: no se aplica. Los avisos llegan solo a administradores.
- La suma de "Vencimientos cambiados" en el Excel. E2E en escritorio y celular.

## 10. Fuera de este diseño

- Cambiar el vencimiento de muchos socios a la vez (por ejemplo, un cierre del gimnasio). Si Cosmos lo necesita, va en su propio diseño.
- Límite de meses congelados al año.

## 11. Decisiones confirmadas (2026-12-30)

1. El cambio de la regla (§7).
2. Que "Cambiar vencimiento" también necesite la aprobación del administrador.
3. Que congelar a alguien al día siga sin aprobación para el staff.
4. Hoy el staff puede corregir el inicio del plan de quien no tiene pagos (los importados), y eso también puede borrar deuda. Se propone dejarlo así mientras Cosmos termina de ordenar sus fichas.

## 12. Precisiones al construirlo (2026-12-30)

1. **Una ruta por permiso.** `PUT /v1/socios/:id/vencimiento` reúne "no cobrar meses" y "cambiar el vencimiento"; `POST /congelar` conserva su forma y acepta a quien debe solo si lo pide un administrador, con el vencimiento que vio.
2. **Los meses se cuentan de a uno**, también en un plan trimestral.
3. **En un plan por días, "desde" no puede ser anterior al vencimiento:** esos días ya están pagados. Para compensarlos está "Cambiar vencimiento".
4. **Reactivar se anota siempre que corrió el vencimiento**, también en quien estaba al día al congelar.
5. **"Se dejaría de cobrar" cuenta periodos** al precio de hoy. En un plan trimestral, o por días que sigue vencido, puede no mostrarse aunque la fecha se mueva.
6. **Un socio con cambios anotados cuenta como "con historial"** al eliminar sus datos: queda anonimizado.
7. **Una solicitud normal de congelar** ya no se aplica si el socio venció mientras esperaba: queda "Ya no se pudo aplicar" y se pide de nuevo.
8. **Un panel abierto desde antes** no reconoce los tipos nuevos en Solicitudes hasta recargar la página.
