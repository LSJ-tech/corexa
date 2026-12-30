# Informe del mes en Excel (etapa 1) — diseño

Fecha: 2026-12-29. Estado: aprobado por el usuario, programación de la etapa 1 incluida.

## Para qué

Los Excel de hoy son listas planas: las fechas llegan como texto (no se ordenan), los montos sin
formato, sin filtros y sin ningún resumen. El dueño de un gimnasio quiere abrir un archivo y ver
cómo le fue en el mes: cuánto cobró, contra qué, quién le debe y cuánta gente entra.

## Qué se hace

1. Entrada **Reportes** en el menú (grupo Gestión), para quien tiene `reportes.ver`
   (administrador y staff; el entrenador no). Se elige el mes y se aprieta **Descargar informe**.
2. `GET /v1/exportaciones/informe?mes=AAAA-MM`: un Excel con cuatro hojas, **Resumen**, **Pagos**,
   **Por cobrar** y **Asistencia**.
3. Los dos Excel que ya existen (socios y pagos; asistencia) pasan a tener fechas que se ordenan,
   montos en pesos, filtros y encabezado fijo. No cambian sus columnas ni su orden.

La **etapa 2** (el mismo resumen como dashboard en pantalla, dentro de Reportes) va en otro PR.

No hay migraciones, dependencias, variables de entorno, precios ni reglas de cobro nuevas.

## Enfoques considerados

- **Gráficos nativos de Excel, escritos con la librería que ya se usa (elegido).**
  `write-excel-file` permite agregar partes al archivo; un gráfico nativo se edita, se copia a una
  presentación y se imprime nítido. Se probó con Excel 16: abre sin reparar nada.
- Gráficos como imagen: se ven igual en todas partes, pero no se editan y obligan a dibujar en el
  servidor (dependencia nueva).
- Cambiar a otra librería con gráficos: dependencia nueva y reescribir lo que ya funciona.

## Hoja Resumen

Ocho columnas iguales, sin líneas de cuadrícula, horizontal y ajustada al ancho al imprimir.

- Título: nombre del gimnasio. Debajo, "Informe de diciembre de 2026"; si el mes está en curso se
  agrega "del 1 al 29, mes en curso".
- Una línea fija: "Pagos y asistencia son del mes elegido. Socios activos, morosos y deuda son de
  hoy, 29-12-2026: COREXA no guarda cómo estaban en meses anteriores."
- Tarjetas (título, número grande, nota):

| Tarjeta              | Número                          | Nota                                                             |
| -------------------- | ------------------------------- | ---------------------------------------------------------------- |
| Cobrado en el mes    | pagos no anulados del mes       | variación contra el mes anterior, o que no hay con qué comparar  |
| Pagos recibidos      | cantidad de no anulados         | cuántos anulados hay (no suman), si los hay                      |
| Por cobrar hoy       | deuda de vencidos y morosos     | cuántos socios deben                                             |
| Socios nuevos        | `fecha_ingreso` dentro del mes  | "Ingresaron en el mes"                                           |
| Socios activos hoy   | activos                         | cuántos al día y por vencer                                      |
| Socios morosos hoy   | morosos                         | cuántos vencidos además                                          |
| Ingresos al gimnasio | ingresos no anulados del mes    | promedio por día con ingresos                                    |
| Dejaron de venir     | 15 días o más sin entrar, a hoy | "15 días o más sin entrar"                                       |

  Las dos últimas solo aparecen si el gimnasio registra asistencia.

- Gráficos nativos, dos por fila: **Cobrado por mes** (seis meses que terminan en el elegido),
  **Cobrado por medio de pago**, **Cobrado por plan** (los 10 mayores) e **Ingresos por hora**
  (promedio por día, entre la primera y la última hora con ingresos). Un gráfico sin ningún valor
  no se dibuja y los demás ocupan su lugar.
- Debajo, las tablas con los números de cada gráfico. La de planes los trae todos y dice "Según el
  plan que tiene hoy cada socio": los pagos no guardan el plan.

## Hoja Pagos

Título, "Total cobrado" y cantidad; después la tabla con filtros y encabezado fijo: Fecha, Nombre,
Apellido, Plan actual, Medio, Referencia, Registrado por, Monto, Estado, Monto anulado, Motivo de
anulación. Un pago anulado va tachado y en gris, con **Monto vacío** y su valor en **Monto
anulado**: así cualquier suma de la columna Monto da lo cobrado.

El total es un número calculado por COREXA, no una fórmula: la vista previa del celular y del correo
muestra vacías las fórmulas sin valor guardado.

## Hoja Por cobrar

Deuda total, cantidad de socios y "Al 29-12-2026"; después la tabla con filtros: Nombre, Apellido,
Teléfono, Plan, Estado, Venció el, Días de atraso, Cuotas que debe, Total que debe. Son los socios
activos **vencidos y morosos**, con la misma cuenta del panel (`deudaDeFila`), del atraso más
antiguo al más reciente. Quien está por vencer todavía no debe y no aparece.
Se dice "cuotas" y no "meses" porque en un plan trimestral una cuota son tres meses.

## Hoja Asistencia

Tres tablas lado a lado: ingresos por día del mes, promedio de ingresos por hora y quién dejó de
venir (nombre, apellido, último ingreso). Sale de `reporteDeAsistencia`, sin reglas nuevas. No se
incluye si el gimnasio no tiene ningún ingreso hasta el último día del informe.

## Reglas

- **Mes:** `AAAA-MM`, desde 2020-01 hasta el mes en curso (hora de Chile). La página ofrece 24.
- **Mes en curso:** llega hasta hoy y se compara con los mismos días del mes anterior, igual que el
  Dashboard. Un mes cerrado se compara con el mes anterior completo.
- **Aislamiento:** todo pasa por `enContexto` y RLS. Sin gimnasio en la sesión, 403.
- **Auditoría:** `exportacion.informe`, con el mes y cantidades (pagos, socios por cobrar, ingresos).
  Nunca nombres, teléfonos ni montos.
- **Datos personales:** el informe no lleva RUT, correo ni fecha de nacimiento. `cache-control:
  no-store`, como los demás.
- **Texto como texto:** un nombre o plan que empiece con "=" nunca se convierte en fórmula, tampoco
  en los gráficos, que se escriben en XML escapado.

## Límites conocidos

- Activos, morosos y deuda de un mes pasado no se pueden reconstruir: no hay historial.
- Los gráficos se probaron en Excel de escritorio. LibreOffice, Google Sheets y la vista previa del
  iPhone leen el mismo formato, pero no se han probado.
