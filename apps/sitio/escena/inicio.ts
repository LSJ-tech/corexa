// Lo único que se carga con la página. La escena (y Three.js) se pide después,
// y si el equipo no puede dibujarla queda el fondo con degradado.

const lienzo = document.querySelector<HTMLCanvasElement>('#escena');

function hayWebGL(): boolean {
  try {
    return document.createElement('canvas').getContext('webgl2') !== null;
  } catch {
    return false;
  }
}

async function cargar(destino: HTMLCanvasElement): Promise<void> {
  try {
    const { iniciar } = await import('./escena.ts');
    iniciar(destino, window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (error) {
    document.documentElement.classList.remove('con-escena');
    console.warn('No se pudo mostrar la escena 3D.', error);
  }
}

if (lienzo && hayWebGL()) {
  // Antes de que cargue la escena, para que la página no salte cuando llegue.
  document.documentElement.classList.add('con-escena');
  const partir = () => void cargar(lienzo);
  if (document.readyState === 'complete') partir();
  else window.addEventListener('load', partir, { once: true });
}
