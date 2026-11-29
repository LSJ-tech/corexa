/**
 * El RUT que el socio pidió recordar en su propio celular. No es una credencial: solo
 * sirve para marcar el ingreso sin volver a escribirlo.
 */
const CLAVE = 'corexa-rut-cartel';

export function leerRut(): string | null {
  try {
    return localStorage.getItem(CLAVE);
  } catch {
    // Navegación privada sin almacenamiento: se escribe cada vez.
    return null;
  }
}

export function recordarRut(rut: string | null): void {
  try {
    if (rut === null) localStorage.removeItem(CLAVE);
    else localStorage.setItem(CLAVE, rut);
  } catch {
    // Sin almacenamiento no hay nada que recordar.
  }
}
