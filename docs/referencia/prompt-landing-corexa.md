# Prompt para Claude Code: landing 3D de corexa.cl

> Antes de pegarlo: copia el archivo `corexa-demo.html` (el demo que ya funciona) dentro de la carpeta de tu proyecto actual de corexa.cl, por ejemplo en `docs/referencia/`. Luego abre Claude Code en la carpeta del proyecto y pega todo lo que está bajo la línea.

---

Quiero actualizar la landing page de **Corexa** (corexa.cl), una plataforma SaaS para gimnasios en Chile (ERP: alumnos, planes, pagos y recordatorios automáticos de pago; **hoy se envían por correo** y más adelante se agregará WhatsApp Business). La landing debe tener una **escena 3D que avanza con el scroll**, estilo “sitio web cinematográfico”.

En el proyecto dejé `corexa-demo.html` (búscalo; probablemente en `docs/referencia/`): es un **prototipo funcional de referencia** en un solo archivo con Three.js. Léelo completo. La idea es **llevar ese concepto a la landing que ya existe**, integrado al código actual de forma ordenada y mantenible. No copies el archivo tal cual.

## Proyecto existente: actualizar, no empezar de cero

Este proyecto **ya existe** y la página de Corexa ya está construida. No crees un proyecto nuevo ni cambies el framework.

1. Primero revisa el proyecto: framework, estructura de carpetas, cómo están hechas las páginas y componentes, estilos (CSS, Tailwind, etc.), dependencias y cómo se publica en Render.
2. Dime en pocas líneas qué encontraste y qué partes vas a tocar. **Espera mi OK antes de modificar archivos.**
3. Conserva todo lo que ya funciona: rutas, el panel o app interna si está en este mismo proyecto, la lógica existente, formularios conectados, SEO y la configuración de despliegue.
4. Reutiliza los textos y secciones que ya existan cuando calcen con lo de abajo; si hay contenido que no aparece aquí, no lo borres: pregúntame.
5. Trabaja en una rama nueva (`landing-3d`) y haz commits pequeños por paso.

Librerías a agregar (si no están): **Three.js** con `EffectComposer` + `UnrealBloomPass`, **GSAP + ScrollTrigger** y **Lenis**. Si el proyecto usa React, puedes usar React Three Fiber + drei en vez de Three.js directo; elige lo que encaje mejor con lo que ya hay y explícame por qué.

## Marca

- Fondo azul noche `#101828` (más profundo: `#0b1120`).
- Violeta principal `#8b5cf6`. Para botones con texto blanco usa `#7c3aed` (contraste accesible).
- Lavanda de apoyo `#c4b5fd`.
- Texto `#f9fafb`, texto secundario `#9aa3b5`.
- Rojo coral `#ff5a3c` solo para “deudas / cobros pendientes”. Lavanda casi blanca `#e9e3ff` para las partículas de “avisos enviados”.
- Logotipo: “corexa” en minúscula, con la última “a” en violeta. Isotipo: una C redondeada con una barra vertical lavanda adentro (en el demo hay un SVG aproximado; deja el logo como componente para reemplazarlo luego por el SVG oficial en `public/logo.svg`).
- Tipografías (Google Fonts): **Unbounded** (títulos), **Inter** (texto), **JetBrains Mono** (etiquetas tipo HUD).

## Estructura de la página

1. **Menú fijo**: logo, enlaces “Cómo funciona”, “Cobros”, “Funciones”, y botón “Pedir demo”. En móvil solo logo + botón.
2. **Hero**: “Plataforma para gimnasios”, título enorme “corexa”, bajada “El sistema que ordena tu gimnasio: alumnos, planes, pagos y recordatorios automáticos en un solo lugar.” e indicador “Desliza para ver cómo funciona”.
3. **01 / 03 — Adiós al Excel**: los alumnos viven en planillas sueltas; las celdas rojas son cobros que alguien debe recordar. Corexa junta todo en una ficha por alumno.
4. **02 / 03 — Cobros sin perseguir a nadie**: recordatorios automáticos **por correo** antes y después del vencimiento. Incluye una vista previa de un correo de ejemplo (asunto, remitente “Gimnasio Cosmos · enviado por Corexa” y texto) y una etiqueta “Próximamente también por WhatsApp”.
5. **03 / 03 — Todo tu gimnasio en un lugar**: chips de funciones (Alumnos y planes, Pagos y vencimientos, Recordatorios por correo, Asistencia) y formulario “Solicitar una demo” (nombre del gimnasio + WhatsApp).
6. **Footer**: corexa.cl.

Los textos de cada sección van en paneles de vidrio (fondo semitransparente + blur), que se alternan izquierda/derecha para dejar ver la escena, con esquinas resaltadas en lavanda y una etiqueta mono tipo `corexa.gym / cobros`. Los paneles quedan fijos (sticky) mientras la escena cambia detrás.

## Escena 3D (canvas fijo detrás de todo)

Cientos de cubos (`InstancedMesh`, un solo draw call) que se transforman entre estados según el scroll:

- **Estado 0 — Isotipo**: al cargar, los cubos vuelan desde posiciones aleatorias y forman la **C** con un núcleo esférico brillante al centro y dos nodos en los extremos. Leve flotación y rotación con el mouse.
- **Estado 1 — Planilla**: la C se desarma en una grilla plana tipo Excel (celdas gris azulado, ~13% en coral = deudas).
- **Estado 2 — Gimnasio**: los cubos se apilan en **torres** con un **pasillo al centro**. La cámara entra y recorre el pasillo. Al fondo hay una **barra olímpica 3D** (barra metálica, 3 discos por lado con bordes iluminados en lavanda) que gira lento. **Discos** flotan entre las torres. Piso con cuadrícula violeta, **estelas de luz** que pasan hacia la cámara y **partículas lavanda** que suben desde las torres (los avisos enviados).
- **Estado 3 — Cierre**: todo vuelve a formar la C para el llamado a la acción.

Detalles:
- Cada cubo se mueve con un pequeño desfase aleatorio, para que la transformación se vea orgánica.
- La cámara sigue un recorrido por puntos clave (hero → planilla → sube y entra al pasillo → llega a la barra → vuelve a la C). En escritorio, desplaza el encuadre para que el objeto 3D no quede tapado por el panel de texto.
- Bloom moderado: los bordes y el núcleo brillan, pero el texto debe seguir leyéndose bien.
- Si es posible, modela la barra y los discos con geometrías de Three.js (no hace falta Blender). Deja el código preparado para reemplazarlos luego por un modelo `.glb`.

## Rendimiento y accesibilidad (muy importante)

- La mayoría verá la página **desde el celular** (llegan por Instagram). En móvil: menos cubos (~400), `pixelRatio` máximo 1.5, bloom a menor resolución, barra más pequeña.
- Pausa el render cuando la pestaña no está visible.
- Si WebGL no está disponible, muestra un fondo con degradado y la página sigue funcionando.
- Respeta `prefers-reduced-motion`: sin animaciones automáticas ni scroll suave.
- Botones y campos de al menos 44 px, foco visible, contraste AA.
- Meta tags SEO y Open Graph (título “Corexa · Plataforma para gimnasios”, descripción, imagen de vista previa), `lang="es-CL"` y favicon con el isotipo.
- Meta objetivo: Lighthouse sobre 85 en rendimiento en móvil.

## Ojo con los recordatorios

Hoy los recordatorios son **solo por correo**. En ninguna parte de la landing prometas WhatsApp como algo que ya funciona: solo puede aparecer como “Próximamente”. Si en la página actual hay textos que dicen que Corexa ya envía WhatsApp, corrígelos y avísame cuáles cambiaste.

## Formulario

Si el proyecto ya tiene un formulario conectado (correo, base de datos, etc.), **úsalo tal cual**. Si no tiene, al enviar abre WhatsApp con un mensaje prellenado (`https://wa.me/56900000000?text=...`) con el nombre del gimnasio. Deja el número en una constante fácil de cambiar (`WHATSAPP_NUMBER`) y valida que los campos no estén vacíos.

## Organización del código

Sigue las convenciones que ya tiene el proyecto. Separa la escena 3D en módulos o componentes propios (configuración, cubos y estados, objetos de gimnasio, partículas, recorrido de cámara), para que no quede todo en un solo archivo gigante. El canvas 3D debe cargarse de forma diferida (lazy) para no frenar la primera carga de la página.

## Cómo trabajar

1. Revisa el proyecto y lee `corexa-demo.html`. Propón un plan corto y espera mi OK.
2. Ajusta primero el HTML/CSS de la landing (que todo se lea bien sin 3D); luego agrega la escena paso a paso: C → planilla → torres y pasillo → barra y discos → cierre.
3. Después de cada paso, levanta el servidor de desarrollo y dime qué revisar.
4. Al final, corre el build, revisa que no se rompa nada más del sitio y actualiza el README con lo nuevo. No hagas push ni publiques en Render sin preguntarme.
