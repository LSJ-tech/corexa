# Logo del gimnasio en Mi carnet: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que el ícono de Mi carnet y la parte de arriba del carnet lleven el logo del gimnasio, subido desde Configuración.

**Architecture:** el navegador arma dos PNG cuadrados con un `canvas`; la API los revisa, los limpia y los guarda en una tabla propia con RLS; una ruta pública los entrega por el código del carnet y, si no hay logo, entrega el ícono de COREXA. El manifiesto (Android) y la etiqueta `apple-touch-icon` (iPhone) apuntan a esa ruta.

**Tech Stack:** el del repositorio. Sin dependencias ni variables nuevas.

**Spec:** `docs/superpowers/specs/2026-12-29-logo-del-gimnasio-design.md` (aprobada el 2026-12-29).

**Rama:** `logo-gimnasio`, desde `main` con el PR #74.

## Precisiones respecto del diseño

1. **"Quitar logo" vacía las dos columnas**, no borra la fila: `invariantes.test.ts` solo permite que la aplicación borre en `envios_datos`, y esa regla se mantiene.
2. **El ícono de COREXA que entrega la API** es una copia de los dos archivos del panel, en `apps/api/recursos/`. Una prueba compara que sean idénticos. No se responde con una redirección, porque no está comprobado que el iPhone la siga al guardar un ícono.
3. **Next deja de agregar los íconos de la raíz** cuando una página declara `icons`. Por eso el carnet declara los dos: `icon` (`/icon.svg`, como hoy) y `apple`.

## Global Constraints

- Tamaños exactos: **192 × 192** y **512 × 512**. Máximo guardado: **150 KB** (153.600 bytes) y **800 KB** (819.200 bytes).
- Archivo que elige la persona: `image/png`, `image/jpeg` o `image/webp`, de hasta **10 MB**. No sale del navegador.
- Permiso: `configuracion.gestionar`. Sin permisos nuevos.
- La aplicación no recibe `DELETE` sobre la tabla ni `UPDATE` de `gimnasio_id`.
- La ruta pública responde igual (200 y el ícono de COREXA) para un código inventado, mal escrito, cambiado, de un gimnasio inactivo, con la función apagada o sin logo.
- La imagen y el código del carnet nunca van en la auditoría, los registros ni los mensajes de error.
- El nombre del ícono sigue siendo "Mi carnet". El manifiesto conserva todo lo demás.
- Los archivos de `brand/` no se modifican. No se cambian los textos legales, `VERSION_TERMINOS` ni `VERSION_AVISO_PRIVACIDAD`.
- **Repositorio público:** nunca el logo de un cliente real. Las pruebas generan su propia imagen.

## Review Focus

1. **Un logo claro con fondo transparente sobre fondo blanco:** no se ve. La vista previa debe mostrar exactamente lo que se guarda (Task 3).
2. **Un archivo que dice ser imagen y no lo es, o una foto HEIC del iPhone:** un mensaje claro, sin romper la pantalla (Task 3).
3. **Un PNG con texto oculto, con datos después del final o que se infla a cientos de MB:** se limpia o se rechaza, sin gastar memoria (Task 1).
4. **El socio abre su carnet con la API nueva y el panel anterior, o al revés, durante el despliegue:** el carnet se ve igual (Task 2 y Task 4).
5. **El carnet deja de servir (cambiaron el enlace):** la página lo dice y el ícono no revela de qué gimnasio era (Task 2).

---

### Task 1: Guardar el logo

**Files:** Create `apps/api/prisma/migrations/20270103000000_logo_del_gimnasio/migration.sql`, `apps/api/src/modules/configuracion/png.ts`, `apps/api/src/modules/configuracion/logo.ts`, `apps/api/tests/unit/png.test.ts`, `apps/api/tests/apoyo/png.ts`, `apps/api/tests/integracion/gestion/logo-gimnasio.test.ts`, `apps/api/tests/integracion/seguridad/logo-aislamiento.test.ts`. Modify `apps/api/prisma/schema.prisma`, `apps/api/prisma/seed/sembrar.ts`, `apps/api/src/app.ts`, `apps/api/tests/integracion/seguridad/invariantes.test.ts`, `packages/shared/src/auditoria.ts`, `packages/shared/src/esquemas/gestion.ts`.

**Produces:**
- Tabla `logos_gimnasio`: `gimnasio_id` (PK, FK a `gimnasios` `ON DELETE CASCADE ON UPDATE RESTRICT`), `icono_192 BYTEA`, `icono_512 BYTEA`, `creado_en`, `actualizado_en`. CHECK: las dos imágenes están o ninguna; `octet_length` dentro de los máximos. RLS con `USING` y `WITH CHECK` por `app_gimnasio_id()`. `GRANT SELECT, INSERT` y `UPDATE ("icono_192", "icono_512", "actualizado_en")`. Modelo `LogoGimnasio`.
- `png.ts`: `limpiarPng(datos: Buffer, lado: 192 | 512): Buffer | null`. Exige la firma, un `IHDR` de `lado × lado` sin entrelazado, el CRC de cada parte (`crc32` de `node:zlib`) y que `inflateSync` de los `IDAT`, con `maxOutputLength` igual al tamaño esperado, dé justo ese tamaño. Devuelve solo `IHDR`, `sRGB`, `gAMA`, `PLTE`, `tRNS`, `IDAT` e `IEND`, y descarta lo que venga después de `IEND`. Cualquier falla devuelve `null`, nunca una excepción.
- En `packages/shared`: `LADOS_ICONO = [192, 512] as const`; `MAXIMO_ICONO = { 192: 153_600, 512: 819_200 } as const`; `esquemaLogoEntrada` (`strictObject` con `icono192` e `icono512` en base64); `esquemaLogo` (`{ logo: string | null }`, el de 192 como `data:image/png;base64,…`); `ACCIONES_AUDITORIA.CONFIGURACION_LOGO: 'configuracion.logo'`.
- `rutasLogo(prisma)` en `/v1/configuracion/logo`: `GET` y `PUT` (con `bodyLimit` de 1,5 MB) responden `esquemaLogo`; `DELETE` responde `{ logo: null }`. Una imagen que no pasa responde 400 con `No pudimos usar esa imagen. Prueba con otro PNG o JPG.` Auditoría: `{ logo: 'subido' }` o `{ logo: 'quitado' }`; quitar cuando no hay logo no anota nada.
- `tests/apoyo/png.ts`: `pngLiso(lado: number, color?: [number, number, number]): Buffer`.

- [ ] **Step 1: pruebas que fallan.** Unitarias de `limpiarPng`: uno válido vuelve igual; con `tEXt`, `eXIf` y bytes después de `IEND` vuelve sin ellos y sigue siendo válido; `null` para un JPG, un archivo vacío, uno cortado, un CRC malo, 191 × 192, 512 donde va 192, entrelazado, sin `IDAT` y un `IDAT` que se infla más de lo esperado. Integración: administrador y staff suben, leen, reemplazan y quitan; el entrenador recibe 403 y sin sesión 401; una imagen mala responde 400 y conserva el logo anterior; los tamaños cruzados responden 400; la auditoría no contiene la imagen; el cuerpo de más de 1,5 MB responde 413 y las demás rutas siguen con su límite. Aislamiento: el gimnasio A no lee ni cambia el de B; sin contexto no se ve nada; no se puede cambiar `gimnasio_id` ni borrar. `eliminar_gimnasio_vacio` funciona con un logo subido. `invariantes`: agregar `logos_gimnasio` a la lista y subir 31 a 32.
- [ ] **Step 2:** FAIL. **Step 3:** migración y código. **Step 4:** esas pruebas, `configuracion`, `gimnasios-alta-baja`, `seed` y `db:drift` → PASS.
- [ ] **Step 5:** commit `feat(configuracion): guardar el logo de cada gimnasio`.

### Task 2: Entregar el ícono por el código del carnet

**Files:** Create `apps/api/src/modules/carnet/icono.ts`, `apps/api/recursos/icono-corexa-192.png`, `apps/api/recursos/icono-corexa-512.png`, `apps/api/tests/unit/icono-corexa.test.ts`. Modify `apps/api/src/modules/carnet/rutas-publicas.ts`, `packages/shared/src/esquemas/carnet.ts`, `packages/shared/src/esquemas/carnet.test.ts`, `apps/api/tests/integracion/gestion/carnet.test.ts`.

**Consumes:** `LogoGimnasio`, `LADOS_ICONO` y `pngLiso` de Task 1; `buscarCarnetPorCodigo`, sin cambios.

**Produces:**
- `GET /v1/carnet/:codigo/icono/:lado` (`lado`: `192` o `512`; otro valor, 400). Siempre 200 con `content-type: image/png`, `cache-control: private, max-age=300`, `cross-origin-resource-policy: same-site` y `x-content-type-options: nosniff`. Mismo límite que el carnet, con contador propio. No exige `Origin`: los íconos los pide el teléfono y no una página.
- `icono.ts`: `iconoDeCorexa(lado: 192 | 512): Buffer`, leído una vez de `apps/api/recursos/` con `import.meta.url` (misma profundidad en `src` y en `dist`).
- `esquemaCarnet`: `conLogo: z.boolean().default(false)` en `carnet` y en `recepcion`. El valor por defecto deja que el panel nuevo entienda a una API anterior.

- [ ] **Step 1: pruebas que fallan.** Con logo, los dos tamaños entregan los bytes guardados y `conLogo` es `true`, también para un socio inactivo; sin logo, con el logo quitado, con un código inventado, uno mal escrito, el anterior a "Cambiar QR y enlace", la función apagada y el gimnasio inactivo, entrega el de COREXA con las mismas cabeceras; el logo de A nunca sale con un código de B; reemplazar el logo cambia la respuesta; el esquema acepta una respuesta sin `conLogo`; los archivos de `recursos/` son idénticos a los de `apps/admin/public/brand/`; el código no aparece en los registros.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** esas pruebas y `carnet-aislamiento` → PASS. Además, `pnpm --filter @corexa/api build` y comprobar con `node` que la versión compilada encuentra los archivos.
- [ ] **Step 5:** commit `feat(carnet): entregar el ícono con el logo del gimnasio`.

### Task 3: Subir el logo desde Configuración

**Files:** Create `apps/admin/src/lib/icono-logo.ts`, `apps/admin/src/components/configuracion/tarjeta-logo.tsx`, `apps/admin/e2e/logo.spec.ts`, `apps/admin/e2e/imagen.ts`. Modify `apps/admin/src/app/(panel)/configuracion/page.tsx`, `apps/admin/playwright.config.ts` (agregar `'logo'` a `TAMBIEN_EN_CELULAR`).

**Consumes:** las rutas y los esquemas de Task 1.

**Produces:**
- `icono-logo.ts`: `leerImagen(archivo: File): Promise<ImageBitmap | null>` (`null` si no se puede leer) y `dibujarIcono(imagen: ImageBitmap, lado: 192 | 512, opciones: { fondo: string; tamano: number }): Promise<string>` (PNG en base64, sin el prefijo `data:`). `canvas` sin transparencia y `imageSmoothingQuality: 'high'`; la imagen se centra y entra completa en `lado × tamano / 100`. Los dos tamaños se dibujan desde la imagen original.
- `TarjetaLogo`, después de la tarjeta de los días y antes de "Cobro en línea", con los textos del §2 del diseño. "Color de fondo" es un `input type="color"` que parte en `#ffffff`; "Tamaño", un `input type="range"` de 60 a 140 que parte en 86. Los dos aparecen solo al elegir una imagen. La vista previa es el PNG de 192 que se enviará, de 96 px, con esquinas redondeadas y `alt="Vista previa del ícono"`, y debajo "Mi carnet".
- Mensajes: `Logo guardado.`, `Logo quitado.`, `Esa imagen pesa más de 10 MB.` y `No pudimos leer esa imagen. Usa un PNG o JPG.` Confirmación al quitar: `¿Quitar el logo? Mi carnet vuelve al ícono de COREXA.`
- `e2e/imagen.ts`: `pngDePrueba(lado: number, color: [number, number, number]): Buffer`.

- [ ] **Step 1: E2E que fallan** (escritorio y celular): elegir una imagen muestra la vista previa; cambiar el fondo y el tamaño la cambia; guardar avisa y al recargar sigue ahí; reemplazar y quitar funcionan; un archivo de texto llamado `logo.png` muestra el mensaje y no envía nada; el staff puede y el entrenador no ve Configuración; el color de fondo elegido aparece en la esquina del PNG guardado. Capturas a 1280 y 390 px, sin desborde.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** ese archivo y `sprint-3.spec.ts` en los dos proyectos → PASS.
- [ ] **Step 5:** commit `feat(panel): subir el logo del gimnasio en Configuración`.

### Task 4: Mostrarlo en el carnet y en el ícono

**Files:** Modify `apps/admin/src/app/carnet/[codigo]/manifest.webmanifest/route.ts`, `apps/admin/src/app/carnet/[codigo]/page.tsx`, `apps/admin/src/components/carnet/carnet.tsx`, `apps/admin/src/components/pagina-publica.tsx`, `apps/admin/e2e/carnet.spec.ts`, `apps/admin/e2e/logo.spec.ts`.

**Consumes:** la ruta del ícono y `conLogo` de Task 2; `URL_API` de `apps/admin/src/lib/api.ts`.

**Produces:**
- Manifiesto: `icons` con `src` igual a `<URL_API>/v1/carnet/<código>/icono/192` y `/512`, `type: 'image/png'` y sin `purpose`, como hoy.
- Página: `icons: { icon: '/icon.svg', apple: '<URL_API>/v1/carnet/<código>/icono/192' }`.
- `PaginaPublica` acepta `imagen?: string`: 72 px, esquinas redondeadas, sobre el título, con `alt=""` porque el nombre va al lado. El carnet la pasa solo con `conLogo`. Si no carga, se oculta.

- [ ] **Step 1: E2E que fallan:** con logo, el carnet lo muestra (`naturalWidth` mayor que 0) y los dos íconos del manifiesto y el de iPhone entregan el logo; sin logo, el carnet se ve como hoy y los íconos son idénticos a los de `/brand/`; hay un solo `apple-touch-icon`; `/login` conserva el suyo; quitar el logo lo saca del carnet; el código sigue sin guardarse en el celular. Capturas a 360 px con y sin logo.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** `logo`, `carnet` e `instalar` en los dos proyectos → PASS.
- [ ] **Step 5:** commit `feat(carnet): el ícono y el carnet llevan el logo del gimnasio`.

### Task 5: Cierre

**Files:** Modify `README.md` (tabla de rutas, "Morosos y configuración" y "Mi carnet"), `CLAUDE.md` (Estado del proyecto).

- [ ] **Step 1:** documentación y commit `docs: logo del gimnasio en Mi carnet`.
- [ ] **Step 2:** formato, lint, tipos, unitarias, build, integración completa con una base recién creada, `db:drift` y E2E completa → PASS. Comprobar que la migración también se aplica después de las del PR #69, que tienen números anteriores.
- [ ] **Step 3:** revisión independiente de toda la rama y sus arreglos.
- [ ] **Step 4:** emulador Android: agregar Mi carnet con logo y sin logo, y captura de los dos íconos. Si Android lo recorta o lo encierra en un marco que lo hace ilegible, se corrige antes del PR.
- [ ] **Step 5:** PR, CI y SonarCloud en verde. La fusión espera el OK del usuario.

**Fuera del repositorio, al publicar:** dejar listo el PNG del logo de Cosmos y agregar el paso "Sube el logo" a la guía para encender Mi carnet, antes de enviar los enlaces.
