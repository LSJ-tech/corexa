/** Teléfono chileno en formato E.164, por ejemplo "+56912345678". Es la forma que se guarda. */
export type TelefonoE164 = string & { readonly __marca: 'TelefonoE164' };

const CODIGO_PAIS = '56';
// El "+" solo puede ir al comienzo (opcionalmente dentro de un paréntesis: "(+56)").
const CARACTERES_PERMITIDOS = /^\(?\+?[\d\s().-]+$/;
// Número nacional de 9 dígitos: celulares empiezan con 9; fijos con 2 (Santiago) o 3 a 7 (regiones).
const NUMERO_NACIONAL = /^[2-79]\d{8}$/;

/**
 * Valida y normaliza un teléfono chileno a E.164. Acepta espacios, guiones, puntos y
 * paréntesis, con o sin +56. Devuelve null si no es un número chileno válido.
 */
export function normalizarTelefono(valor: string): TelefonoE164 | null {
  const texto = valor.trim();
  if (!CARACTERES_PERMITIDOS.test(texto)) return null;

  let digitos = texto.replaceAll(/\D/g, '');
  const conPrefijoInternacional = texto.includes('+') || digitos.startsWith('00');
  if (digitos.startsWith('00')) digitos = digitos.slice(2);

  let nacional: string;
  if (conPrefijoInternacional) {
    if (!digitos.startsWith(CODIGO_PAIS)) return null;
    nacional = digitos.slice(CODIGO_PAIS.length);
  } else if (digitos.length === 11 && digitos.startsWith(CODIGO_PAIS)) {
    nacional = digitos.slice(CODIGO_PAIS.length);
  } else {
    nacional = digitos;
  }

  if (!NUMERO_NACIONAL.test(nacional)) return null;
  return `+${CODIGO_PAIS}${nacional}` as TelefonoE164;
}

/**
 * Indica si el número es un celular chileno. Ser celular no garantiza que tenga
 * WhatsApp, y nunca reemplaza el consentimiento del socio para contactarlo por ahí.
 */
export function esCelular(telefono: string): boolean {
  return /^\+569\d{8}$/.test(telefono);
}

/** Teléfono para mostrar: "+56 9 1234 5678". Si no es válido, lo devuelve tal como viene. */
export function formatearTelefono(valor: string): string {
  const telefono = normalizarTelefono(valor);
  if (telefono === null) return valor;
  const nacional = telefono.slice(1 + CODIGO_PAIS.length);
  if (nacional.startsWith('9') || nacional.startsWith('2')) {
    return `+${CODIGO_PAIS} ${nacional.slice(0, 1)} ${nacional.slice(1, 5)} ${nacional.slice(5)}`;
  }
  return `+${CODIGO_PAIS} ${nacional.slice(0, 2)} ${nacional.slice(2, 5)} ${nacional.slice(5)}`;
}

/** Para las pantallas: un socio importado puede no tener teléfono. */
export function textoTelefono(telefono: string | null): string {
  return telefono === null ? 'Sin teléfono' : formatearTelefono(telefono);
}
