# Elevación visual del panel (2026-11-29)

Pedido del usuario: llevar la interfaz a nivel de producto comercial sin tocar backend,
reglas de negocio, rutas, permisos ni el logotipo.

## Problemas encontrados en la auditoría

- Cinco indicadores iguales: nada destacaba. El detalle "0 ingresaron" iba en verde.
- Estado de cobranza como seis barras moradas, sin relación con el color de cada estado.
- Gráfico sin eje, total ni detalle por columna; el mes en curso parecía una caída.
- El menú lateral no quedaba fijo: en listas largas se iba con la página.
- El aviso de soporte parecía una advertencia y el de instalar empujaba el Dashboard.
- Una tarjeta con sombra por cada socio, ingreso, moroso y usuario.
- Estilos de enlace-botón copiados en varias pantallas.

## Dirección

El panel responde, en este orden: cuánto entró, cuánto falta cobrar, cómo está la cartera,
qué hay que resolver hoy y el detalle.

- **Un solo cuadro de mando** con las cifras (el dinero pesa más que los conteos) y una barra
  con toda la cartera por estado. Es el elemento propio del producto.
- **Superficies planas** separadas por líneas. La sombra queda para lo que flota.
- **Morado con intención:** acción principal, navegación activa, enlaces y mes en curso.
- **Listas en un panel**, con columnas en escritorio y filas compactas en celular.
- Manrope para títulos y cifras, Inter para la interfaz, números tabulares.

## Datos del Dashboard

No cambia ninguna fórmula (`2026-11-27-dashboard-ejecutivo.md`). Se suma:

| Elemento | Origen |
| --- | --- |
| Total del período | Suma de los 6 meses que ya envía `/v1/dashboard` |
| Porcentajes de cartera y por medio | Calculados sobre esos mismos conteos y montos |
| Últimas llegadas (6, sin las anuladas) | `/v1/asistencia/hoy`, permiso `asistencia.ver` |

No se muestran evolución de socios ni selector de período: la API no entrega esos datos.

## Colores de la barra de cartera

`#16a34a` al día, `#eab308` por vencer, `#ea580c` vencido, `#991b1b` moroso, `#94a3b8`
congelado. Entre segmentos contiguos pasan la separación para daltonismo (ΔE 11,3 mínimo) y
la de visión normal (ΔE 20,4). Amarillo y gris quedan bajo 3:1 contra blanco: por eso la
leyenda siempre nombra y cuenta cada estado.

## Gráfico de ingresos

Una sola serie en barras: `#8b5cf6` para los meses cerrados y `#5b21b6` para el mes en curso,
que además lo dice en el eje. El monto exacto aparece al pasar el cursor, tocar o enfocar la
columna; solo el mes en curso y el más alto lo llevan siempre a la vista.

## Pendiente

- El logotipo usa la fuente del sistema (ver `docs/marca.md` §5).
- Un lector de pantalla real y un iPad no se probaron.
