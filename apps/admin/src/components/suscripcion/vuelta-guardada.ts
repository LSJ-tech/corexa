import { z } from 'zod';

/**
 * La vuelta de Mercado Pago que todavía espera resultado, guardada en el navegador: la dirección se
 * limpia al llegar y, sin esto, al recargar volvería el botón de pagar. No lleva datos personales
 * y es solo una ayuda: si el almacenamiento no está disponible, la página funciona igual.
 */

const CLAVE = 'corexa.pago-corexa';
const MS_VALIDA = 24 * 60 * 60_000;

export interface Vuelta {
  cobroId: string;
  pagoId: string | null;
  /** Mercado Pago dijo en la dirección que se aprobó. */
  dicePagado: boolean;
}

const esquemaGuardada = z.object({
  cobroId: z.string().min(1).max(64),
  pagoId: z.string().min(1).max(64).nullable(),
  dicePagado: z.boolean(),
  guardadaEn: z.number(),
});

function comoJson(texto: string): unknown {
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
}

/** Lo guardado, si está bien formado y no venció; si no, se borra. */
export function leerVueltaGuardada(): Vuelta | null {
  try {
    const texto = localStorage.getItem(CLAVE);
    if (texto === null) return null;
    const leida = esquemaGuardada.safeParse(comoJson(texto));
    if (!leida.success || Date.now() - leida.data.guardadaEn >= MS_VALIDA) {
      localStorage.removeItem(CLAVE);
      return null;
    }
    const { cobroId, pagoId, dicePagado } = leida.data;
    return { cobroId, pagoId, dicePagado };
  } catch {
    return null;
  }
}

/** Una cancelación (sin número de pago ni aprobación) no se guarda: no hay nada que esperar. */
export function guardarVuelta(vuelta: Vuelta): void {
  if (!vuelta.dicePagado && vuelta.pagoId === null) return;
  try {
    localStorage.setItem(CLAVE, JSON.stringify({ ...vuelta, guardadaEn: Date.now() }));
  } catch {
    // Sin almacenamiento solo se pierde la vuelta al recargar.
  }
}

/** Borra lo guardado de ese cobro (el de otro se conserva). */
export function olvidarVuelta(cobroId: string): void {
  if (leerVueltaGuardada()?.cobroId !== cobroId) return;
  try {
    localStorage.removeItem(CLAVE);
  } catch {
    // Vence solo a las 24 horas.
  }
}
