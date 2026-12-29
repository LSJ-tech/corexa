# Logo del gimnasio en Mi carnet

Fecha: 2026-12-29. Pedido y aprobado por el usuario ese día.

Amplía `2026-12-25-mi-carnet-design.md`: cambia el dibujo del ícono y agrega el logo arriba del carnet. No cambia el QR, el enlace ni cómo se registra un ingreso.

## 1. Por qué

El socio agrega Mi carnet a la pantalla de inicio de su celular y ve el ícono de COREXA, una marca que no conoce. Con el logo de su gimnasio lo reconoce y lo encuentra.

**Conviene tenerlo antes de enviar los enlaces.** El iPhone guarda el dibujo del día en que se agregó el ícono y no lo actualiza. Android puede actualizarlo después, sin garantía. Quien ya lo agregó tendría que agregarlo otra vez.

**No es parte de esto:** el logo en la tablet, los correos, el cartel, el panel ni la página de pago. Tampoco un ícono distinto por sucursal o por socio.

## 2. Cómo se usa

**Configuración → "Logo del gimnasio"** (administrador y staff):

```
┌───────────────────────────────────────────────┐
│ Logo del gimnasio                             │
│ Es el ícono de Mi carnet en el celular del    │
│ socio y aparece arriba en su carnet.          │
│                                               │
│  ┌────────┐   [ Elegir imagen ]               │
│  │  LOGO  │   PNG o JPG, de hasta 10 MB       │
│  │        │                                   │
│  └────────┘   Color de fondo  [ blanco ▢ ]    │
│   Mi carnet   Tamaño          ──●─────        │
│                                               │
│  Quien ya agregó el ícono a su celular tiene  │
│  que agregarlo de nuevo para ver el cambio.   │
│                                               │
│  [ Guardar logo ]            [ Quitar logo ]  │
└───────────────────────────────────────────────┘
```

- La vista previa es la misma imagen que se guarda, con las esquinas redondeadas como en el iPhone.
- "Tamaño" existe porque muchos logos vienen con margen: permite agrandarlos hasta que se lean.
- Se puede subir **antes** de que COREXA encienda Mi carnet. Así queda listo para el primer envío.
- "Quitar logo" pide confirmar y vuelve al ícono de COREXA.

**En el celular del socio:** el ícono lleva el logo y sigue llamándose "Mi carnet", porque los celulares cortan los nombres largos. En la página, el logo va arriba del nombre del gimnasio. La marca COREXA se mantiene donde está.

**Sin logo no cambia nada:** se ve el ícono de COREXA y la página de siempre.

## 3. Alternativas

| | Cómo | Resultado |
|---|---|---|
| **A (elegida)** | Cada gimnasio sube su logo en Configuración y se guarda en la base | Sirve para todos, sin publicar una versión por gimnasio |
| B | El logo como archivo del proyecto | Más rápido para uno, pero el repositorio es público y cada gimnasio nuevo exige publicar |
| C | Un servicio aparte para guardar imágenes | Otra cuenta, otra clave y otro costo para unos pocos archivos de menos de 1 MB |

## 4. Cómo funciona

1. **El navegador prepara la imagen.** Dibuja el logo sobre el color de fondo y crea dos PNG cuadrados, de 192 y 512 píxeles. No hacen falta librerías nuevas en el servidor, y la foto original nunca sale del equipo.
2. **La API no confía en lo que recibe.** Revisa que sean PNG de esos tamaños exactos, que se puedan descomprimir y que no pasen del máximo, y guarda solo las partes que dibujan la imagen. Descarta los textos y datos ocultos que pueda traer el archivo.
3. **Tabla `logos_gimnasio`:** una fila por gimnasio con los dos PNG. Va aparte de `gimnasios` para que las demás consultas no carguen la imagen. Tiene `gimnasio_id` y RLS como todas. "Quitar logo" vacía las imágenes: la aplicación sigue sin permiso para borrar filas.
4. **El ícono se pide con el código del carnet:** `GET /v1/carnet/<código>/icono/<192|512>`. Entrega el logo del gimnasio o, si no hay, el ícono de COREXA. Un código inventado, cambiado o de un gimnasio con la función apagada recibe también el de COREXA: la respuesta no dice si el código existe.
5. **iPhone y Android lo toman de lugares distintos.** Android lee el manifiesto; el iPhone, una etiqueta de la página. Se cambian los dos.
6. **El panel no pide el logo por su cuenta** para armar el manifiesto: todas las solicitudes saldrían desde una sola dirección y chocarían con el límite por IP. La dirección del ícono se arma solo con el código.

## 5. Datos, permisos y auditoría

- Permiso: `configuracion.gestionar`, el mismo de Configuración (administrador y staff). El entrenador no lo ve. El superadmin lo hace entrando con el acceso de soporte.
- Auditoría: `configuracion.logo`, con "subido" o "quitado". La imagen no va en la bitácora.
- El logo no es un dato personal. No cambian los textos legales, `VERSION_TERMINOS` ni `VERSION_AVISO_PRIVACIDAD`.
- Al eliminar un gimnasio vacío, su logo se borra con él.
- Peso máximo guardado: 150 KB y 800 KB por gimnasio. Con la base actual alcanza de sobra.

## 6. Al publicar

- Una migración que solo agrega la tabla. Sin variables de entorno.
- API y panel se publican juntos. Si el panel queda listo primero, por un par de minutos un carnet nuevo no podría agregarse a la pantalla de inicio en Android; hoy ningún gimnasio real tiene Mi carnet encendida.
- Volver a la versión anterior no pierde nada: solo reaparece el ícono de COREXA.

## 7. Pruebas

- **Automáticas:** permisos por rol; un gimnasio no ve ni cambia el logo de otro; archivos falsos, de otro tamaño, dañados o demasiado grandes se rechazan; los datos ocultos se descartan; códigos sin logo, inventados y con la función apagada reciben el ícono de COREXA; subir, reemplazar y quitar desde el panel en celular y escritorio.
- **En el emulador Android:** agregar el ícono y ver que lleve el logo.
- **A mano, antes de enviar los enlaces:** subir el logo en el gimnasio de prueba y agregar el ícono en un iPhone y en un Android reales.

## 8. Precisiones de lo construido

- "Quitar logo" vacía las dos imágenes y no borra la fila: la aplicación no tiene permiso de borrar en la tabla.
- El ícono de COREXA que entrega la API es una copia de los dos archivos del panel (`apps/api/recursos/`), y una prueba exige que sean idénticos. No se usa una redirección, porque no está comprobado que el iPhone la siga al guardar un ícono.
- La API revisa cada PNG por dentro: tamaño exacto, suma de verificación de cada parte y cantidad justa de píxeles. Solo guarda las partes que dibujan; las de una animación se descartan.
- La API acepta el canal de transparencia, porque Chrome y Firefox lo escriben siempre, aunque el dibujo sea opaco. Que el ícono no sea transparente lo asegura el panel, que dibuja sobre el color de fondo.
- Guardar el logo admite 60 intentos cada 15 minutos por conexión: es la ruta que más ocupa en la base.
- Una foto muy granulada a tamaño completo puede pasar los 800 KB y se rechaza con "No pudimos usar esa imagen". A un logo no le ocurre.
- La imagen que elige la persona puede tener hasta 60 millones de píxeles; una más grande se rechaza sin abrirla, porque agotaría la memoria del equipo.
- El celular puede tardar hasta 5 minutos en mostrar un logo recién cambiado.
