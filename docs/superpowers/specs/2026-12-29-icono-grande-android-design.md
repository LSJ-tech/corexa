# Ícono de Mi carnet más grande en Android

Fecha: 2026-12-29. Pedido y aprobado por el usuario ese día.

Amplía `2026-12-29-logo-del-gimnasio-design.md`. No cambia el iPhone, la página del carnet, el QR ni los enlaces.

## 1. Por qué

Android encierra el ícono de Mi carnet en un círculo blanco y lo muestra a poco más de la mitad del ancho. El logo de un gimnasio se reconoce, pero sus letras apenas se leen. Al ícono de COREXA le pasa lo mismo.

Conviene resolverlo **antes de enviar los enlaces**: los íconos ya agregados podrían no actualizarse.

## 2. Qué se ve

- **En Android:** el logo ocupa casi todo el círculo, sin recortarse. En el emulador, el de prueba quedó una vez y media más grande.
- **Sin logo:** el ícono de COREXA también crece. Es el mismo dibujo sobre blanco, no uno nuevo.
- **En el iPhone y en el carnet:** nada cambia.

En **Configuración → "Logo del gimnasio"**, al elegir una imagen se ven los dos resultados:

```
┌───────────────────────────────────────────────┐
│ Logo del gimnasio                             │
│                                               │
│  ┌──────┐   .──────.    [ Elegir imagen ]     │
│  │ LOGO │  (  LOGO  )   PNG o JPG, hasta 10 MB│
│  └──────┘   '──────'                          │
│   iPhone    Android     Color de fondo  [ ▢ ] │
│                         Tamaño       ──●───── │
└───────────────────────────────────────────────┘
```

- El logo se ajusta solo para que quepa en el círculo. No hay un control nuevo.
- "Tamaño" mueve los dos. En Android se detiene en el máximo que no se recorta.
- Con un logo ya guardado y sin elegir otra imagen, se ve solo el del iPhone, como hoy.

## 3. Alternativas

| | Cómo | Resultado |
|---|---|---|
| **A (recomendada)** | La imagen de 512, que hoy solo usa Android, pasa a dibujarse para el círculo | Sin tablas, rutas ni migraciones nuevas |
| B | Una tercera imagen solo para Android | Más peso en la base, una migración y otra revisión de seguridad, para el mismo resultado en la pantalla de inicio |
| C | Pedirle al gimnasio que achique el logo hasta que quepa | También se achica en el iPhone, y depende de que cada uno acierte |

## 4. Cómo funciona

1. **El manifiesto del carnet** declara la imagen de 512 como `maskable`: le dice a Android que puede llenar el círculo con ella. La de 192 queda igual, y es la que usan el iPhone y la página.
2. **El navegador dibuja la de 512 aparte.** Busca la parte visible del logo (lo que se distingue del color de fondo), la centra y la agranda hasta que su punto más lejano quede dentro del **61 % central**.
3. **Por qué 61 % y no 80 %.** El estándar web promete el 80 %, pero Android solo garantiza el 61 %. En el emulador se ve el 66 %: con 80 % el logo de prueba salió recortado y con 61 % salió entero.
4. **Tamaño:** hasta 86, que es el valor inicial, el de Android crece junto con el del iPhone. Sobre 86 ya no crece.
5. **Si no se distingue nada del fondo** (un logo blanco sobre blanco), se usa la imagen completa. Una foto cuenta entera: queda como un cuadrado dentro del círculo.
6. **El ícono de COREXA de 512 que entrega la API** cambia por el mismo ícono sobre blanco, dentro del 61 %. El de 192 sigue idéntico al del panel.

La API no cambia su revisión: siguen siendo dos PNG de 192 y 512, con los mismos máximos.

## 5. Datos, permisos y seguridad

Sin cambios: ni tablas, ni permisos, ni auditoría, ni textos legales, ni variables de entorno.

## 6. Al publicar

- **Los logos guardados antes hay que subirlos de nuevo.** Se dibujaron para la versión anterior y Android podría recortarles las esquinas. COREXA no puede rehacerlos, porque la imagen original nunca sale del equipo.
- Si el panel se publica antes que la API, por unos minutos el ícono de COREXA sale algo recortado. Ningún gimnasio real tiene Mi carnet encendida.
- Quien ya agregó el ícono tiene que agregarlo de nuevo para verlo más grande.

## 7. Pruebas

- **Automáticas:** el manifiesto declara cada imagen como corresponde; en la imagen de 512 todo lo visible queda dentro del 61 %, con un logo redondo, uno cuadrado, uno alargado y uno con mucho margen; el control de tamaño no lo saca del círculo; la vista previa de Android en celular y escritorio; el ícono de COREXA sin logo.
- **En el emulador Android:** con logo y sin logo.
- **A mano, antes de enviar los enlaces:** en un Android y un iPhone reales.

**Lo que el emulador no muestra:** en un celular real y con la página publicada, Android puede instalar el ícono por otro camino y dejar más margen. En ese caso el logo se vería algo más chico que en la prueba, pero nunca recortado. Cada marca usa además su propia forma (Samsung, por ejemplo, un cuadrado redondeado).
