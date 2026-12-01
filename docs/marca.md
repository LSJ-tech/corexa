# COREXA — Identidad de marca

> Documento obligatorio para todo lo visual. La marca nunca modifica reglas de negocio, arquitectura multi-tenant, modelo de datos ni seguridad (ver `CLAUDE.md`).

**Visión:** COREXA — Manage smarter. Grow further.

## 1. Arquitectura de marca

- **COREXA:** marca principal. Plataforma de gestión empresarial para simplificar, centralizar y optimizar la administración de negocios.
- **COREXA Gym:** primer producto comercial, para gimnasios pequeños y medianos y centros deportivos (socios, membresías, pagos, vencimientos, morosidad).
- Productos futuros (solo visión, **no se desarrollan en el MVP**): COREXA Finance, COREXA Inventory, COREXA Bookings, COREXA Business.

La arquitectura técnica no debe impedir sumar estos productos después, pero no se crean módulos, rutas ni tablas para ellos ahora.

## 2. Personalidad

Debe transmitir: confianza, innovación, eficiencia, seguridad, escalabilidad, profesionalismo empresarial.

Tono de los textos de la interfaz: claro, cercano y profesional, en español de Chile. Frases cortas, verbos de acción ("Registrar pago", "Ver morosos"), sin tecnicismos para el usuario final.

## 3. Paleta

| Token | Color | Uso |
| --- | --- | --- |
| `brand-deep` | `#101828` | Identidad, navegación lateral, encabezados, fondo del isotipo |
| `brand-primary` | `#7C3AED` | Color principal de interacción: botones primarios, enlaces, foco, selección |
| `brand-accent` | `#A78BFA` | Acentos e indicadores sobre `brand-deep`. **No usar para texto sobre fondo blanco** (contraste insuficiente) |
| `white` | `#FFFFFF` | Fondo de superficies y tarjetas |
| `surface` | `#F1F5F9` | Fondo general de la aplicación, filas alternas |
| `text-strong` | `#334155` | Texto secundario y etiquetas |
| `text-muted` | `#64748B` | Texto de apoyo (tagline del logotipo, ayudas) |

**Colores semánticos de cobranza** (independientes de la marca, siempre con texto o ícono):

| Estado | Color |
| --- | --- |
| Al día | Verde |
| Por vencer | Amarillo |
| Vencido | Naranjo |
| Moroso | Rojo |
| Congelado / inactivo | Gris |

Definir los tonos exactos de los colores semánticos en la propuesta visual, cumpliendo contraste WCAG AA para texto (4,5:1) sobre los fondos donde se usen.

Evitar: gradientes excesivos (el único gradiente permitido es el del isotipo), colores demasiado saturados, interfaces recargadas, decoración que dificulte la operación diaria.

**Cambio de azul a morado (2026-11-28):** el usuario entregó el logotipo definitivo, morado
(`#8B5CF6` y `#C4B5FD`), y delegó la decisión. El sistema pasa a morado; los botones usan `#7C3AED`
para que el texto blanco cumpla contraste (5,7:1). Donde este documento hable de azul y cian, manda
esta nota.

**Ajuste del 2026-11-29 (elevación visual):** `surface` pasa a `#F4F5F7` y `text-muted` a
`#596579` (5,40:1 sobre `surface`, así que ya sirve fuera de blanco). Detalle en
`docs/superpowers/specs/2026-11-29-elevacion-visual.md`.

**Rediseño "Mezcla" (2026-11-30, aprobado por el usuario):** el color indica urgencia. Los estados
se muestran con color lleno y su nombre: al día `#0F7B5A` (texto blanco, 5,3:1), por vencer
`#FFC533`, vencido `#F26B1D`, moroso `#C81E1E` (texto blanco, 5,9:1) y congelado o inactivo
`#CBD5E1` (los demás, con texto `brand-deep`). `#4C1D95` para los bloques de lo cobrado y el
encabezado de la ficha. La entrada activa del menú va llena en `brand-primary`. Los círculos con
iniciales usan solo morados y grises, para no parecer un estado. Esto reemplaza el "evitar colores
demasiado saturados" solo en estados y bloques. Detalle en
`docs/superpowers/specs/2026-11-30-rediseno-mezcla.md`.

## 4. Tipografía

**Desde el 2026-11-30:** IBM Plex Sans para interfaz y títulos (reemplaza a Inter y Manrope). El
logotipo no cambia.

Propuesta a validar en la propuesta visual:
- **Interfaz:** Inter (legible en tamaños pequeños, excelente para tablas y números).
- **Títulos y marca:** una sans geométrica (por ejemplo Manrope o Sora), usada con moderación.
- Cargar las fuentes con `next/font` (autohospedadas, sin depender de servicios externos en tiempo de ejecución).
- Números de dinero y fechas con cifras tabulares para que se alineen en tablas.

## 5. Logotipo e isotipo

Archivos oficiales en `brand/` (proporcionados por el dueño del producto; **no crear, redibujar ni modificar**):

| Archivo | Uso |
| --- | --- |
| `corexa-logo-horizontal.svg` | Logotipo horizontal para fondo claro (login, documentación, correos) |
| `corexa-logo-horizontal-oscuro.svg` | Logotipo horizontal para fondo oscuro (menú lateral) |
| `corexa-logo-vertical.svg` | Logotipo vertical (pantalla de carga, documentos, redes) |
| `corexa-logo-monocromatico.svg` | Una sola tinta (impresión, sellos, fondos donde el color no funciona) |
| `corexa-isotipo.svg` | Isotipo solo: favicon, íconos PWA, avatar, espacios reducidos |

**Estado (2026-11-28):** del usuario llegó `corexa-logo-horizontal-oscuro.svg` (texto claro). Con su
autorización se derivaron `corexa-logo-horizontal.svg` (solo cambia el color del texto a `#101828`) y
`corexa-isotipo.svg` (el símbolo sin cambios sobre un cuadrado `brand-deep`). Faltan el vertical y el
monocromático. La descripción del isotipo de abajo es anterior al logotipo entregado.

Concepto del isotipo: una "C" trazada como arco continuo que envuelve un **núcleo** (el "core" del negocio), con un nodo de conexión en su extremo, sobre un cuadrado redondeado azul profundo. El gradiente azul → cian representa integración y tecnología. Se lee bien desde 16 px.

Pendientes del logotipo (los resuelve el dueño del producto, no Claude Code):
- El texto del logotipo usa la fuente del sistema (Arial), por lo que puede verse distinto según el dispositivo. Para producción, el texto "COREXA" debe convertirse a trazos (paths) con la tipografía definitiva.
- Mientras tanto, Claude Code puede generar íconos PWA y favicon **rasterizando** `corexa-isotipo.svg` sin alterarlo.

## 6. Aplicación en el sistema

| Lugar | Marca |
| --- | --- |
| Pantalla de inicio de sesión | Logotipo COREXA |
| Panel y menú lateral | COREXA Gym (logotipo para fondo oscuro sobre `brand-deep`) |
| Encabezado del panel | Nombre del gimnasio como negocio administrado, por ejemplo "Gimnasio Cosmos", con COREXA Gym como producto |
| Título de la pestaña | "Sección · COREXA Gym" |
| Correos automáticos | Remitente "COREXA Gym"; el contenido menciona al gimnasio del socio |
| Plantillas de WhatsApp | El texto nombra al gimnasio del socio (el socio se relaciona con su gimnasio, no con COREXA) |
| PWA | Nombre "COREXA Gym", ícono = isotipo, color de tema `#101828` |
| Documentación | COREXA |

El nombre del gimnasio cliente nunca se presenta como si fuera la marca del software. Futuro: en la app de socios de marca blanca (fuera del MVP) manda la marca del gimnasio, con un discreto "con tecnología de COREXA".

## 7. Sistema visual

Design tokens centralizados (Tailwind + `packages/ui`) para: colores, tipografías, tamaños, espaciados (escala de 4 px), radios (suaves, por ejemplo 8–12 px), sombras discretas, y los componentes: botones, campos de formulario, tablas, tarjetas, modales, toasts, etiquetas de estado, estados vacíos y de error, skeletons.

Accesibilidad: contraste WCAG AA, foco visible con `brand-primary`, áreas táctiles de al menos 44 px en móvil, nada comunicado solo con color.

## 8. Experiencia SaaS

Login profesional, dashboard con indicadores claros, navegación intuitiva, perfil y cuenta del usuario, configuración del gimnasio, estados de carga/error/vacío, mensajes de confirmación, diseño para computador, tablet y teléfono, y espacio visual preparado para una futura sección de suscripción y planes comerciales (sin cobros en el MVP).

## 9. Criterio de implementación

Antes de implementar la interfaz (Sprint 1B), presentar una propuesta breve con:

1. Concepto gráfico aplicado al producto.
2. Paleta definitiva, incluidos los tonos exactos de los colores semánticos y su contraste.
3. Tipografías definitivas.
4. Uso del logotipo e isotipo en cada lugar.
5. Boceto del dashboard de COREXA Gym (desktop y móvil).
6. Estructura de los componentes visuales y de los tokens.

Esperar aprobación antes de implementar cambios visuales importantes. La prioridad sigue siendo un MVP funcional, seguro, mantenible y comercializable.
