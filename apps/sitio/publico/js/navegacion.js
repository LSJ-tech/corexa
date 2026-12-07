// Pestañas del recorrido por el sistema y menú del celular. Sin este script la
// página sigue entera: las pantallas se ven una bajo otra y el menú abre y cierra.

/** A qué pestaña lleva una tecla, o `null` si la tecla no es de navegación. */
export function pestanaPara(tecla, actual, total) {
  const destinos = {
    ArrowRight: (actual + 1) % total,
    ArrowLeft: (actual - 1 + total) % total,
    Home: 0,
    End: total - 1,
  };
  return destinos[tecla] ?? null;
}

function armarPestanas(recorrido) {
  const barra = recorrido.querySelector('.recorrido__pestanas');
  const botones = [...barra.querySelectorAll('button')];
  const vistas = botones.map((boton) =>
    recorrido.querySelector(`#${boton.getAttribute('aria-controls')}`),
  );

  const elegir = (indice) => {
    botones.forEach((boton, i) => {
      boton.setAttribute('aria-selected', String(i === indice));
      boton.tabIndex = i === indice ? 0 : -1;
      vistas[i].hidden = i !== indice;
    });
  };

  barra.setAttribute('role', 'tablist');
  botones.forEach((boton, i) => {
    boton.setAttribute('role', 'tab');
    vistas[i].setAttribute('role', 'tabpanel');
    vistas[i].setAttribute('aria-labelledby', boton.id);
    boton.addEventListener('click', () => {
      elegir(i);
    });
    boton.addEventListener('keydown', (evento) => {
      const destino = pestanaPara(evento.key, i, botones.length);
      if (destino === null) return;
      evento.preventDefault();
      elegir(destino);
      botones[destino].focus();
    });
  });
  barra.hidden = false;
  recorrido.classList.add('recorrido--pestanas');
  elegir(0);
}

function armarMenu(menu) {
  const cerrar = () => {
    menu.open = false;
  };
  menu.addEventListener('click', (evento) => {
    if (evento.target.closest('a')) cerrar();
  });
  document.addEventListener('click', (evento) => {
    if (!menu.contains(evento.target)) cerrar();
  });
  document.addEventListener('keydown', (evento) => {
    if (evento.key !== 'Escape' || !menu.open) return;
    cerrar();
    menu.querySelector('summary').focus();
  });
}

if (typeof document !== 'undefined') {
  for (const recorrido of document.querySelectorAll('[data-pestanas]')) armarPestanas(recorrido);
  const menu = document.querySelector('.menu');
  if (menu) armarMenu(menu);
}
