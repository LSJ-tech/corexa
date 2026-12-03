# Página de presentación de COREXA Gym en corexa.cl (2026-12-03)

Pedida por el usuario. Estructura aprobada en la conversación ("dale me gusto"). Este documento es el
diseño corto que se aprueba antes de construir.

## Intención

`corexa.cl` hoy no abre nada (`app.corexa.cl` es el panel y `api.corexa.cl` el servidor). La página
tiene **un solo trabajo**: que un dueño de gimnasio pequeño o mediano, que llega por recomendación,
**contacte al usuario o agende una reunión**. Todo lo demás existe para llevarlo al botón.

## Metas, no metas y anti-metas

- **Metas:** que se entienda en 10 segundos qué es COREXA Gym y para quién; que el botón de contacto
  esté siempre a la vista; que cargue al instante en un celular con mala señal.
- **No metas:** precios (se conversan), registro o prueba gratis desde la web, formulario, blog, varios
  idiomas, otros productos de COREXA (decisión del usuario: COREXA es solo para gimnasios).
- **Anti-metas:** prometer algo que el sistema no hace; mostrar datos reales de socios; nombrar un
  cliente sin su permiso; una página lenta o recargada.

## Contacto (opción A, aprobada)

- Botón **Escríbeme por WhatsApp** al número personal del usuario, **+56 9 3774 2898** (decisión suya,
  sabiendo que será público), con el mensaje ya escrito: "Hola, quiero conocer COREXA Gym para mi
  gimnasio." El botón también va **flotante** (pedido del usuario), siempre a la vista en celular y
  escritorio, y se repite en tres bloques.
- Botón **Agendar una reunión**: **todavía no hay agenda**. Se deja preparado (un dato en un solo
  archivo) y no se muestra hasta tener el enlace.
- Sin formulario: no hay servidor ni correo que proteger del spam.

## Enfoques considerados

1. **Sitio aparte, estático, en Cloudflare (elegido por el usuario).** Gratis, rapidísimo, el DNS ya
   está ahí, y editar la página no vuelve a desplegar el panel.
2. Dentro del panel de Render: cada cambio de texto despliega la aplicación en producción, y mezcla lo
   público con la parte con sesión. Descartado.
3. Repo y hosting aparte en Vercel: dos repos y habría que mover el DNS de `corexa.cl`. Descartado.

## Decisiones técnicas (mías)

- **HTML y CSS simples, sin framework ni paso de compilación.** Carpeta `apps/sitio` del monorepo, sin
  dependencias de ejecución ni JavaScript en la página. Nada que se desactualice.
- **IBM Plex Sans autohospedada** (la tipografía definida en `docs/marca.md`), sin pedir nada a
  servicios externos. Logotipos de `brand/` sin tocar. Colores de la marca y de los estados "Mezcla".
- **Capturas reales del panel** con datos ficticios del seed (Playwright), no dibujos: es la prueba de
  que el producto existe.
- **Publicación con la CLI `cf`** en Cloudflare (`corexa.cl`); `www.corexa.cl` redirige a `corexa.cl`.
- Accesible (contraste AA, foco visible, áreas táctiles de 44 px) y con metadatos para buscadores y
  para compartir por WhatsApp (título, descripción e imagen).

## Estructura (7 bloques)

1. **Portada** (dirección A): "Sabe quién te debe sin revisar planillas." La lista de socios con sus
   estados de color. WhatsApp.
2. **Qué resuelve en tu día a día:** cobrar a tiempo, saber quién entra, socios ordenados, pasar tu
   Excel al sistema.
3. **El cartel de entrada** (dirección B): el QR, "Ingreso registrado" y la opción de no registrar a
   quien tiene deuda.
4. **El aviso de cobro** (dirección C): el mensaje de WhatsApp listo (un clic, no automático) y los
   avisos por correo antes y después del vencimiento. WhatsApp.
5. **Cómo partimos:** conversamos, cargamos tus socios desde tu Excel, capacitamos a tu equipo.
6. **Primer gimnasio: Cosmos.** El dueño de Cosmos autorizó nombrarlo (2026-12-03). Solo hechos: es el
   primero en adoptarlo y parte en diciembre de 2026. Sin cifras ni frases inventadas.
7. **Preguntas frecuentes** (ajuste comercial, aprobado en bloque por el usuario): cuánto cuesta (se
   conversa), si hay que instalar algo, si cobra solo (no), si los socios necesitan app (no), qué pasa
   con los datos (Ley 21.719: el gimnasio es responsable, COREXA encargado) y cómo se pasan los socios.
8. **Cierre y contacto:** "Conversemos 20 minutos sobre tu gimnasio." WhatsApp. Al pie: DevQuad y el
   aviso de privacidad.

## Reglas de contenido

Solo se afirma lo que el sistema hace hoy: socios, planes, pagos y vencimientos, morosos, avisos por
correo, WhatsApp de un clic, ingreso con QR, bloqueo opcional por deuda, importar desde Excel,
reportes, y que funciona desde el celular. No se promete WhatsApp automático (la integración con Meta
no está probada), ni app para socios, ni cobro automático. Español de Chile, frases cortas, verbos de
acción.

## Pendiente

- El **enlace de la agenda** (el botón de agendar no aparece hasta entonces).
- Un enlace de **Ingresar** al panel (`app.corexa.cl`) va en la cabecera y el pie: el equipo de Cosmos
  llegará a `corexa.cl` y necesita encontrar el panel.

## Resuelto al construir (2026-12-03)

- **Cosmos:** autorizado por el dueño.
- **Privacidad de la página:** el pie dice que no usa cookies ni guarda datos y que el número y el
  mensaje de WhatsApp se usan solo para responder.
- **Capturas:** reales del panel (gimnasio ficticio "Gimnasio Demo Norte"), en escritorio y celular (el
  navegador elige la de celular bajo 640 px), más las dos pantallas del cartel.
- **Publicación:** Worker de archivos estáticos `corexa-sitio` con `cf deploy publico` (configuración en
  `apps/sitio/cloudflare.config.ts`), dominios `corexa.cl` y `www.corexa.cl`. `www` redirige con una
  regla de zona porque `_redirects` no admite URLs absolutas. Los archivos públicos van en
  `apps/sitio/publico/` para que la configuración no se publique.
