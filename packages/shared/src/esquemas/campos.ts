import { z } from 'zod';
import { parsearFechaISO } from '../fechas.js';
import { normalizarRut } from '../rut.js';
import { normalizarTelefono } from '../telefono.js';

/**
 * Esquemas de campos comunes. El frontend y el backend usan estos mismos esquemas,
 * así validan igual y muestran los mismos mensajes. Cada uno entrega el valor ya
 * normalizado (por ejemplo, el RUT como "12345678-5").
 */

/** Mayor valor de una columna `integer` de PostgreSQL. */
export const MONTO_MAXIMO = 2_147_483_647;

function textoNormalizado<T extends string>(
  normalizar: (valor: string) => T | null,
  mensaje: string,
) {
  return z
    .string()
    .trim()
    .transform((valor, contexto) => {
      const normalizado = normalizar(valor);
      if (normalizado === null) {
        contexto.issues.push({ code: 'custom', message: mensaje, input: valor });
        return z.NEVER;
      }
      return normalizado;
    });
}

export const esquemaRut = textoNormalizado(
  normalizarRut,
  'Ingresa un RUT válido, por ejemplo 12.345.678-5.',
);

export const esquemaTelefono = textoNormalizado(
  normalizarTelefono,
  'Ingresa un teléfono chileno válido, por ejemplo +56 9 1234 5678.',
);

export const esquemaFecha = textoNormalizado(parsearFechaISO, 'Ingresa una fecha válida.');

export const esquemaEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, { error: 'El correo es demasiado largo.' })
  .pipe(z.email({ error: 'Ingresa un correo válido, por ejemplo nombre@dominio.cl.' }));

/** El correo que queda en una cuenta a la que se le eliminaron los datos: `<id>@…`. */
export const DOMINIO_CUENTA_ELIMINADA = '@eliminado.invalid';

/** El correo de una cuenta del panel: el dominio de las eliminadas no se puede registrar. */
export const esquemaEmailDeCuenta = esquemaEmail.refine(
  (correo) => !correo.endsWith(DOMINIO_CUENTA_ELIMINADA),
  { error: 'Ingresa un correo válido, por ejemplo nombre@dominio.cl.' },
);

/** Pesos chilenos enteros, desde 0 hasta lo que cabe en la base de datos. */
export const esquemaPesos = z
  .number({ error: 'Ingresa un monto en pesos.' })
  .int({ error: 'El monto debe ser un número entero de pesos.' })
  .min(0, { error: 'El monto no puede ser negativo.' })
  .max(MONTO_MAXIMO, { error: 'El monto es demasiado grande.' });
