// Formulario "Solicitar una demo": no guarda nada, abre WhatsApp con el mensaje escrito.

export const WHATSAPP_NUMBER = '56937742898';

const CAMPOS = ['gimnasio', 'telefono'];
const SIN_ESCRIBIR = {
  gimnasio: 'Escribe el nombre de tu gimnasio.',
  telefono: 'Escribe tu WhatsApp.',
};
// Un celular chileno tiene 9 dígitos; se acepta desde 8 para no rechazar a nadie por poco.
const DIGITOS_MINIMOS = 8;

/** Qué le falta a un campo, o '' si está bien. */
export function aviso(campo, valor) {
  if (valor.trim() === '') return SIN_ESCRIBIR[campo];
  if (campo === 'telefono' && valor.replaceAll(/\D/g, '').length < DIGITOS_MINIMOS) {
    return 'Revisa el número: le faltan dígitos.';
  }
  return '';
}

export function faltantes(datos) {
  return CAMPOS.filter((campo) => aviso(campo, datos[campo]) !== '');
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
      formulario.querySelector(`#aviso-${campo.name}`).textContent = aviso(campo.name, campo.value);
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
}

// El WhatsApp flotante se guarda mientras haya a la vista otro llamado a la acción
// (la portada o el formulario): así no los tapa ni compite con ellos.
function apartarElFlotante(llamados) {
  const flotante = document.querySelector('.wsp-flotante');
  if (!flotante) return;
  const visibles = new Set();
  const mirador = new IntersectionObserver((entradas) => {
    for (const { target, isIntersecting } of entradas) {
      if (isIntersecting) visibles.add(target);
      else visibles.delete(target);
    }
    flotante.classList.toggle('wsp-flotante--oculto', visibles.size > 0);
  });
  for (const llamado of llamados) mirador.observe(llamado);
}

if (typeof document !== 'undefined') {
  const formulario = document.querySelector('#formulario-demo');
  if (formulario) conectar(formulario);
  apartarElFlotante(document.querySelectorAll('.hero .acciones, #formulario-demo button'));
}
