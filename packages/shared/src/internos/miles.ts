/** Agrupa los miles con punto, como se escribe en Chile: 1234567 → "1.234.567". */
export function agruparMiles(valor: number): string {
  const digitos = String(valor);
  let resultado = '';
  for (let i = 0; i < digitos.length; i++) {
    if (i > 0 && (digitos.length - i) % 3 === 0) resultado += '.';
    resultado += digitos.charAt(i);
  }
  return resultado;
}
