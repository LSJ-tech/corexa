# Dashboard de Reportes (etapa 2 del informe del mes): diseño

Fecha: 2026-12-29. Estado: aprobado por el usuario el 2026-12-29, con su maqueta.

## Para qué

Ver en pantalla, sin descargar nada, lo mismo que resume el Excel del mes. "Inicio" responde a quién
cobrarle hoy; "Reportes" responde cómo le fue al gimnasio en un mes, y permite mirar meses pasados.

## Qué se ve

1. **Arriba:** el mes, con flechas para el anterior y el siguiente, y "Descargar informe" (el mismo mes).
2. **Del mes elegido:** cobrado y su comparación, con los seis meses que terminan en él (tocar una
   barra lleva a ese mes); pagos recibidos, socios nuevos, ingresos al gimnasio; cobrado por plan
   (los 8 mayores y "Ver todos"); cobrado por medio de pago; a qué hora vienen; qué días de la semana.
3. **Cómo está hoy:** por cobrar, activos, morosos y dejaron de venir, cada uno con su enlace. Va
   aparte y con su fecha, porque no cambia con el mes elegido.

Sin asistencia no aparecen sus cuatro piezas. Sin pagos en el mes, los gráficos lo dicen con texto.

## Enfoques

- **Una ruta nueva que reutiliza `datosDelInforme` (elegido):** los dos muestran lo mismo por
  construcción. `GET /v1/reportes/mes?mes=AAAA-MM`, permiso `reportes.ver`, solo totales.
- Ampliar `/v1/dashboard`: lo haría más lento para todos y mezcla "hoy" con "un mes".
- Una librería de gráficos: dependencia nueva para barras que el panel ya dibuja con CSS.

## Reglas

- La respuesta no lleva nombres, teléfonos ni listas de personas. No se audita, igual que Inicio.
- Aislamiento por RLS. El entrenador no entra (403 en la API, sin entrada en el menú).
- El mes va en la dirección (`/reportes?mes=2026-11`): se puede recargar y volver atrás. Un mes
  inválido o fuera de los 24 que ofrece la página muestra el mes en curso.
- El mes en curso no lleva `?mes`: si la pantalla queda abierta al cambiar de mes, sigue al nuevo.
- Días de la semana: promedio entre los días de esa semana que tuvieron ingresos, como el gráfico por hora.
- Un solo color de serie (`--color-grafico`); el mes elegido se distingue con
  `--color-solido-por-vencer`. Cada barra tiene su valor a la vista o al tocarla, y la descripción
  completa para lectores de pantalla. El color nunca es la única señal.
- Sin migraciones, dependencias ni variables de entorno.

## Precisiones

- "Dejaron de venir" cuenta 15 días o más, igual que el Excel. Con la lista de rescate encendida, su
  enlace va a Rescate, que muestra desde los 7 días: por eso la nota dice siempre "15 días o más sin entrar".
- "Ver a quién cobrar" lleva a Inicio, que ya tiene esa lista con el botón de cobrar.
- La tarjeta que explicaba qué trae el Excel se quita: el resumen queda a la vista y el detalle, en el README.
