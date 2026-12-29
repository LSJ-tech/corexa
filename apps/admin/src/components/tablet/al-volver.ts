/**
 * Llama a `hacer` cada vez que la página vuelve a estar a la vista (por ejemplo, al encender la
 * pantalla). Devuelve cómo dejar de escuchar.
 */
export function alVolverALaVista(hacer: () => void): () => void {
  const revisar = () => {
    if (document.visibilityState === 'visible') hacer();
  };
  document.addEventListener('visibilitychange', revisar);
  return () => {
    document.removeEventListener('visibilitychange', revisar);
  };
}
