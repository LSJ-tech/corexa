/** Un texto legal: títulos y párrafos (una lista de textos es una enumeración). */
export interface SeccionLegal {
  titulo: string;
  parrafos: readonly (string | readonly string[])[];
}

export interface DocumentoLegal {
  titulo: string;
  /** Versión del texto (ver `VERSION_TERMINOS` en el paquete compartido). */
  version: string;
  secciones: readonly SeccionLegal[];
}
