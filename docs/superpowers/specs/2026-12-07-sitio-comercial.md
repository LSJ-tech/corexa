# corexa.cl como página de venta

Pedido del usuario del 2026-12-07 ("SaaS brand & digital experience upgrade"), con la
instrucción de auditar, decidir, implementar y probar sin aprobar cada cambio. Se publica
solo con su OK. Parte de la landing 3D (`2026-12-07-landing-3d.md`).

## Qué se buscaba

Que el dueño de un gimnasio entienda qué es Corexa, confíe y pida una demo. La portada
anterior mostraba el nombre en grande, sin botón ni producto, y el sistema aparecía casi al
final.

## Decisiones

- La escena 3D se conserva y su motor no cambia: pasa a acompañar el mensaje. Único cambio:
  en pantallas angostas la C de la portada va más chica y más arriba, para no tapar el texto.
- El titular es "Cobra sin pasar vergüenza." y bajo él se dice qué es y para quién.
- La portada va sin captura del panel: se probó y al usuario no le gustó. El sistema se ve en
  las pestañas.
- Orden: portada, el problema, los cobros, todo en un lugar, el sistema en cinco pestañas,
  planilla frente a Corexa, seguridad, preguntas y el formulario.
- Las secciones del producto son claras, con los neutros del panel: del recorrido oscuro se
  pasa a la luz del sistema.
- El formulario sigue igual (abre WhatsApp, no guarda nada) y ahora está al final, en su
  propia sección. Rechaza números con menos de 8 dígitos.
- Se quitaron los contadores "01 / 03" y la fuente JetBrains Mono, que solo servía para ellos.
- Sin dependencias nuevas.

## Reglas para los textos

Solo se afirma lo que el sistema hace hoy. Sin testimonios, cifras de clientes ni sellos. De
la Ley 21.719 se describen las herramientas, no se declara cumplimiento. No se mencionan los
respaldos mientras ese texto legal siga sin revisión.

## Capturas

Panel real, Gimnasio Demo Norte (datos del seed en `corexa_test`, más pagos e ingresos
ficticios para que los gráficos tengan forma). Escritorio 1366 px a doble densidad, sin el
menú lateral; celular 390 px. Al cambiar el panel hay que volver a sacarlas.

## Pendiente

- (Hecho el 2026-12-27) Precio publicado: Básico $39.990 y Pro $59.990 al mes, valores netos.
- Enlace para agendar (marcador `AGENDA` en `index.html`).
- Una cita real del dueño de Cosmos, si la quiere dar.
- Medir visitas y clics: hoy la página no usa analítica.
- Lighthouse de la versión nueva y prueba en un celular real.
