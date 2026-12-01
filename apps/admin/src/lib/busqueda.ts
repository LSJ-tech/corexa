/**
 * El buscador del encabezado le entrega el texto a la lista de socios sin pasarlo por la
 * dirección: así un RUT o un nombre no quedan en el historial del navegador.
 */
type Oyente = (texto: string) => void;

let pendiente = '';
const oyentes = new Set<Oyente>();

export function pedirBusqueda(texto: string): void {
  // Con la lista abierta se entrega al tiro; si no, la toma al abrirse.
  if (oyentes.size === 0) pendiente = texto;
  else for (const oyente of oyentes) oyente(texto);
}

export function busquedaPendiente(): string {
  return pendiente;
}

/** La lista abierta recibe las búsquedas siguientes. Devuelve cómo dejar de escuchar. */
export function escucharBusqueda(oyente: Oyente): () => void {
  pendiente = '';
  oyentes.add(oyente);
  return () => {
    oyentes.delete(oyente);
  };
}
