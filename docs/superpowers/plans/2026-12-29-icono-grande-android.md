# Ícono de Mi carnet más grande en Android: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que el logo del gimnasio llene el círculo del ícono de Mi carnet en Android, sin recortarse.

**Architecture:** el navegador dibuja la imagen de 512 aparte de la de 192: mide la parte visible del logo y la ajusta al 61 % central. El manifiesto del carnet declara la de 512 como `maskable`. El ícono de COREXA de 512 que entrega la API, para los gimnasios sin logo, pasa a ser el mismo ícono sobre blanco y dentro de esa zona.

**Tech Stack:** el del repositorio. Sin dependencias, variables, tablas ni migraciones nuevas.

**Spec:** `docs/superpowers/specs/2026-12-29-icono-grande-android-design.md` (aprobada el 2026-12-29).

**Rama:** `icono-android`, desde `logo-gimnasio` (PR #75). Antes de abrir el PR se une `main` con el #75 fusionado.

## Global Constraints

- Zona segura de Android: **61 %** del lado (radio 0,305). Parte que se ve en la vista previa: **72/108** del lado.
- "Tamaño": valor inicial **86**, de 60 a 140. En Android el factor es `min(1, tamaño / 86)`.
- La de **192 no cambia**: mismo dibujo, y sigue siendo la del iPhone, la del carnet y la vista previa actual.
- La API no cambia su contrato, sus máximos (150 KB y 800 KB) ni su revisión.
- El ícono de COREXA no se redibuja: es el mismo archivo del panel, achicado sobre blanco. `brand/` y `apps/admin/public/brand/` no se tocan.
- No cambian los íconos del panel ni el de la tablet ("Ingreso").
- **Repositorio público:** nunca el logo de un cliente real. Las pruebas arman su propia imagen.
- Celular primero: sin desborde a 360 px.

## Review Focus

1. **El color de fondo elegido es el mismo del logo** (logo sobre negro con fondo negro): el margen no cuenta y el logo crece hasta la zona segura (Task 1).
2. **Un logo descentrado o con mucho margen:** queda centrado y grande (Task 1).
3. **Un JPG con halo de compresión:** la suciedad casi invisible alrededor no debe achicar el logo (Task 1).
4. **Nada se distingue del fondo:** no falla; usa la imagen completa (Task 1).
5. **Mover "Tamaño" rápido en un celular:** la vista previa termina en el último valor y es lo que se guarda (Task 1).

---

### Task 1: Dibujar la imagen de Android y mostrarla

**Files:** Modify `apps/admin/src/lib/icono-logo.ts`, `apps/admin/src/components/configuracion/tarjeta-logo.tsx`, `apps/admin/e2e/imagen.ts`, `apps/admin/e2e/logo-panel.ts`, `apps/admin/e2e/logo.spec.ts`.

**Produces:**
- `icono-logo.ts`: `TAMANO_INICIAL = 86` (se muda desde la tarjeta); `dibujarIcono(imagen, opciones)`, que ahora solo dibuja la de 192, y `dibujarIconoAndroid(imagen, opciones): Promise<string>`, la de 512. Las dos reciben `{ fondo: string; tamano: number }` y devuelven el PNG en base64. Comparten el lienzo y `reducir`.
- Cómo mide `dibujarIconoAndroid`: dibuja la imagen sobre el fondo en un lienzo de hasta 256 píxeles de lado. Un píxel es visible si algún canal difiere del fondo en **más de 24**. El centro es el de la caja que encierra lo visible, y el radio, la distancia del centro al píxel visible más lejano. Sin píxeles visibles usa el centro de la imagen y la mitad de su diagonal. La escala hace que ese radio mida `0,305 × 512 × min(1, tamaño / 86)`.
- Tarjeta: al elegir una imagen se ven dos vistas previas con los textos **"iPhone"** y **"Android"**. La de Android es un círculo de 96 px con la imagen de 512 al 150 %, centrada, y su `alt` es `Vista previa en Android`. Sin imagen elegida se ve solo la de hoy, con el texto "Mi carnet". En celular las vistas previas van arriba y los controles abajo; desde `sm`, al lado. El `alt` `Vista previa del ícono` no cambia.
- Se envía exactamente lo que se ve en las dos.
- `e2e/imagen.ts`: `pngPintado(ancho, alto, color: (x, y) => [number, number, number]): Buffer`. `e2e/logo-panel.ts`: `vistaAndroid(page)` y `medirVisible(page, src, fondo): Promise<{ radio: number; centro: [number, number]; lado: number }>`, en fracciones del lado, medido en el navegador a tamaño completo.

- [ ] **Step 1: pruebas que fallan**, en `logo.spec.ts`. "En Android el logo llena el círculo y no se corta", con cinco imágenes: un círculo, un cuadrado de `pngDePrueba(300, AZUL)`, una de 4000 × 1000, un cuadrado chico en una esquina de una imagen blanca, y ese mismo con ruido de hasta 12 por canal en el margen. En cada una:

```ts
const { radio, centro, lado } = await medirVisible(page, (await vistaAndroid(page).getAttribute('src')) ?? '', [255, 255, 255]);
expect(lado).toBe(512);
expect(radio).toBeLessThanOrEqual(0.31);
expect(radio).toBeGreaterThan(0.29);
expect(centro[0]).toBeCloseTo(0.5, 1);
expect(centro[1]).toBeCloseTo(0.5, 1);
```

  "El fondo del mismo color que el margen no cuenta": un cuadrado azul al centro de una imagen negra; con fondo blanco se mide la imagen entera y con fondo `#000000` el azul llena la zona. "El tamaño no saca el logo del círculo": con 140 la imagen de Android es idéntica a la de 86; con 60 el radio queda entre 0,20 y 0,22. "Un logo del color del fondo no rompe nada": blanco sobre blanco muestra las dos vistas y deja guardar. En la prueba larga que ya existe: sin imagen no hay vista de Android; al elegir aparecen "iPhone" y "Android"; el `icono512` enviado es el de la vista de Android; después de guardar vuelve a verse una sola.
- [ ] **Step 2:** correr `e2e/logo.spec.ts` → FAIL por la vista de Android.
- [ ] **Step 3:** código. **Step 4:** `e2e/logo.spec.ts` en `escritorio` y `celular`, lint y tipos → PASS. Capturas a 360, 390 y 1280 px con la imagen elegida.
- [ ] **Step 5:** commit `feat(panel): dibujar el logo para el círculo de Android`.

### Task 2: Decirle a Android que puede llenar el círculo

**Files:** Modify `apps/admin/src/app/carnet/[codigo]/manifest.webmanifest/route.ts`, `apps/api/recursos/icono-corexa-512.png`, `apps/api/src/modules/carnet/icono.ts` (solo el comentario), `apps/api/tests/unit/icono-corexa.test.ts`, `apps/admin/e2e/carnet.spec.ts`.

**Consumes:** `medirVisible` de la Task 1.

**Produces:**
- `icons` del manifiesto: la de 192 igual que hoy, sin `purpose`; la de 512 con `purpose: 'maskable'`.
- `icono-corexa-512.png`: el ícono de 512 del panel sobre blanco, con su parte visible en el 61 % central. **El archivo ya está hecho y probado en el emulador**; lo entrega la sesión principal y no se vuelve a generar.

- [ ] **Step 1: pruebas que fallan.** Unitaria: el de 192 sigue idéntico al del panel; el de 512 pasa `limpiarPng(…, 512)` y ya no es igual al del panel. E2E en `carnet.spec.ts`: el manifiesto declara exactamente

```ts
[
  { src: iconoDe('Ana María', 192), sizes: '192x192', type: 'image/png' },
  { src: iconoDe('Ana María', 512), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
]
```

  y, sin logo, el de 512 que entrega la API tiene esquinas blancas y `medirVisible` da un radio de 0,31 o menos. La comparación con los archivos del panel queda solo para la de 192.
- [ ] **Step 2:** FAIL. **Step 3:** código y archivo. **Step 4:** esa unitaria, `carnet.test.ts` de integración, `e2e/carnet.spec.ts` y `e2e/tablet-dedicada.spec.ts` en los dos proyectos → PASS.
- [ ] **Step 5:** commit `feat(carnet): ícono adaptable en Android`.

### Task 3: Documentación, comprobación y PR (sesión principal)

- [ ] **Step 1:** `README.md` ("Morosos y configuración" y "Mi carnet"): las dos vistas previas, que en Android se ajusta solo y que un logo guardado antes se sube de nuevo. `CLAUDE.md`, "Estado del proyecto": entrada nueva y quitar la propuesta del ícono más grande. §8 del diseño con las precisiones que aparezcan.
- [ ] **Step 2:** Prettier, lint, tipos, build, unitarias, integración del carnet y del logo, `db:drift` y la E2E completa.
- [ ] **Step 3:** revisión independiente de la rama (Opus), y corregir lo que corresponda.
- [ ] **Step 4:** emulador Android con la API y el panel locales: con un logo y sin logo, y comparar con las capturas del diseño. Si algo sale recortado, se corrige antes del PR.
- [ ] **Step 5:** unir `main`, revisar que no haya secretos ni logos reales, subir la rama y abrir el PR.

## Al publicar

Sin migración ni variables. Después: volver a subir el logo en los gimnasios que ya lo tengan y probar en un Android y un iPhone reales antes de enviar los enlaces.
