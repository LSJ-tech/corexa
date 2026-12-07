// Formulario "Solicitar una demo": no guarda nada, abre WhatsApp con el mensaje escrito.

export const WHATSAPP_NUMBER = '56937742898';

const AVISOS = {
  gimnasio: 'Escribe el nombre de tu gimnasio.',
  telefono: 'Escribe tu WhatsApp.',
};

export function faltantes(datos) {
  return Object.keys(AVISOS).filter((campo) => datos[campo].trim() === '');
}

export function enlaceDeDemo(datos) {
  if (faltantes(datos).length > 0) return null;
  const mensaje =
    `Hola, quiero pedir una demo de Corexa para mi gimnasio ${datos.gimnasio.trim()}. ` +
    `Mi WhatsApp es ${datos.telefono.trim()}.`;
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(mensaje)}`;
}

function conectar(formulario) {
  const { gimnasio, telefono } = formulario.elements;
  const resultado = formulario.querySelector('.formulario__resultado');
  const enlace = resultado.querySelector('a');

  formulario.addEventListener('submit', (evento) => {
    evento.preventDefault();
    const datos = { gimnasio: gimnasio.value, telefono: telefono.value };
    const sinCompletar = faltantes(datos);

    for (const campo of [gimnasio, telefono]) {
      const falta = sinCompletar.includes(campo.name);
      campo.setAttribute('aria-invalid', String(falta));
      formulario.querySelector(`#aviso-${campo.name}`).textContent = falta
        ? AVISOS[campo.name]
        : '';
    }

    resultado.hidden = sinCompletar.length > 0;
    if (sinCompletar.length > 0) {
      formulario.elements[sinCompletar[0]].focus();
      return;
    }

    // El enlace queda a la vista por si el navegador bloquea la pestaña nueva.
    enlace.href = enlaceDeDemo(datos);
    window.open(enlace.href, '_blank', 'noopener');
  });

  // El botón parte desactivado: sin este script no habría a dónde enviar.
  formulario.querySelector('button').disabled = false;
  apartarElFlotante(formulario.querySelector('button'));
}

// En pantallas bajas el WhatsApp flotante quedaba encima del botón de la demo:
// mientras ese botón se ve, el flotante se guarda.
function apartarElFlotante(boton) {
  const flotante = document.querySelector('.wsp-flotante');
  if (!flotante) return;
  new IntersectionObserver(([entrada]) => {
    flotante.classList.toggle('wsp-flotante--oculto', entrada.isIntersecting);
  }).observe(boton);
}

if (typeof document !== 'undefined') {
  const formulario = document.querySelector('#formulario-demo');
  if (formulario) conectar(formulario);
}
