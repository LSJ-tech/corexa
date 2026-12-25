/**
 * La página pedida antes de iniciar sesión (por ejemplo, desde el botón de un correo), para llegar
 * a ella después de entrar. Vive en la pestaña y nunca va en la dirección. Si el navegador no deja
 * usar `sessionStorage`, no se hace nada: se entra a la página de siempre.
 */

const CLAVE = 'corexa.destino';

export function recordarDestino(ruta: string): void {
  try {
    sessionStorage.setItem(CLAVE, ruta);
  } catch {
    // Sin almacenamiento no se recuerda.
  }
}

export function destinoRecordado(): string | null {
  try {
    return sessionStorage.getItem(CLAVE);
  } catch {
    return null;
  }
}

export function olvidarDestino(): void {
  try {
    sessionStorage.removeItem(CLAVE);
  } catch {
    // Sin almacenamiento no hay nada guardado.
  }
}
