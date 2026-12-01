# Rediseño "Mezcla" del panel — etapa 1

Fecha: 2026-11-30. **Aprobado por el usuario** ("me gusta hazlo", "vamos con el 1") y autorizado
para publicar ("tienes toda mi autorización y para subirlo").

Maquetas (privadas): página "Mezcla" del lienzo de diseño
`https://claude.ai/artifact/2rPzpR7b4SeA6xsUBQczdm#page-mix`.

## Intención

Que el panel se vea profesional y propio, y que muestre de un vistazo a quién cobrar. El color
indica urgencia: amarillo por vencer, naranjo vencido, rojo moroso, verde al día, gris congelado.

## Alternativas (elegida por el usuario)

1. **Primero la pantalla con los datos que ya existen; después los datos nuevos.** Elegida.
2. Todo de una vez: idéntico a la maqueta, cambio grande.
3. Solo la apariencia, sin lo que necesita datos nuevos.

## Etapa 1 (este cambio): solo el panel, sin cambios en la API

- Letra IBM Plex Sans y estados con color lleno y texto encima (contraste ≥ 4,5:1).
- Menú lateral con el gimnasio y la entrada activa en morado. "Dashboard" pasa a "Inicio".
- Encabezado con buscador de socios (tecla `/`). El texto buscado no va en la dirección, para
  no dejar RUT ni nombres en el historial.
- Celular: barra inferior (Inicio, Socios, Asistencia, Más).
- Inicio: fecha como título, total de renovaciones pendientes, pestañas Por vencer, Vencidos y
  Morosos con la lista "Por cobrar", cobrado del mes en un panel morado, cartera, llegadas,
  vencimientos de 7 días y pagos por medio.
- Socios: filtros por estado con color y cantidad, tabla con botón "Cobrar".
- Ficha: encabezado morado, datos de la membresía, visitas de esta semana y, en computador, el
  cobro fijo al costado. En celular el cobro sigue en ventana.
- Morosos: encabezado rojo y días de atraso más oscuros mientras más antiguos.
- Nada de lo que hoy existe se pierde: anular, congelar, precio especial, código, consentimientos,
  aviso de pago repetido, envío único y la fecha esperada en planes por meses.

### Reglas del cobro al costado

- Se reinicia solo después de registrar o anular un pago, o si cambia el plan o el precio. Si un
  envío falla, **no** se reinicia: el mensaje y la clave de envío se conservan.
- La fecha del pago es "hoy" mientras no se cambie, aunque la ficha quede abierta pasada la
  medianoche.

### Al implementar

- La ficha pide la lista de planes una sola vez y la comparte con el cobro.
- El límite general de la API (300 por minuto y por IP) ahora también se multiplica por
  `FACTOR_LIMITES_AUTH`, que solo existe con `NODE_ENV=test`: las pantallas piden un poco más
  y la tanda de pruebas, desde una sola IP, lo superaba. En producción no cambia.
- La lista "Por cobrar" ordena por urgencia la primera página de cada estado; el orden completo
  llega en la etapa 2.
- Al pagar se quita `?cobrar=1` de la dirección, para que recargar no reabra el cobro.

## Etapa 2 (después, con cambios en la API)

Montos por estado, lista "Por cobrar" combinada y ordenada con WhatsApp, visitas de la semana y
filtro por plan en Socios, gráfico de visitas en la ficha, filtros por atraso y total en Morosos,
y contador de morosos en el menú.

## Metas, no metas y anti-metas

- **Meta:** mismas funciones y permisos, más claros.
- **No meta:** cambiar reglas de negocio, API, base de datos o permisos.
- **Anti-meta:** que un pago se registre dos veces, con fecha equivocada o sin que quien cobra
  vea el nuevo vencimiento.

## Marca

Cambia `docs/marca.md`: tipografía y colores de estado. El logotipo no se toca.

## Plan

1. Tokens, letra, etiquetas de estado y marco (menú, encabezado, barra del celular).
2. Inicio.
3. Socios y Morosos.
4. Ficha y cobro al costado.
5. Verificación (lint, tipos, pruebas, E2E en escritorio y celular, capturas revisadas),
   documentos, publicación y comprobación en producción.
