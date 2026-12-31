const VENTANA_MS = 24 * 60 * 60_000;
export const MAXIMO_POR_CORREO = 5;
export const MAXIMO_POR_GIMNASIO = 100;

export type LimiteDeCorreos = (gimnasioId: string, correo: string, ahora: number) => boolean;

/**
 * Cupo diario de correos pidiendo autorización, por destino y por gimnasio: el formulario es
 * público y no puede servir para llenarle la casilla a nadie. En memoria: la API corre en una
 * sola instancia. `factor` es 1 salvo en los E2E.
 */
export function crearLimiteDeCorreos(factor = 1): LimiteDeCorreos {
  const ventanas = new Map<string, { desde: number; enviados: number }>();

  const ventanaDe = (clave: string, ahora: number) =>
    ventanas.get(clave) ?? { desde: ahora, enviados: 0 };

  return (gimnasioId, correo, ahora) => {
    // Las ventanas vencidas se descartan para que la memoria no crezca.
    for (const [clave, ventana] of ventanas) {
      if (ahora - ventana.desde >= VENTANA_MS) ventanas.delete(clave);
    }
    const cupos = [
      { clave: `correo:${correo}`, maximo: MAXIMO_POR_CORREO * factor },
      { clave: `gimnasio:${gimnasioId}`, maximo: MAXIMO_POR_GIMNASIO * factor },
    ].map(({ clave, maximo }) => ({ clave, maximo, ventana: ventanaDe(clave, ahora) }));
    // Solo gasta cupo lo que se va a enviar.
    if (cupos.some(({ maximo, ventana }) => ventana.enviados >= maximo)) return false;
    for (const { clave, ventana } of cupos) {
      ventanas.set(clave, { ...ventana, enviados: ventana.enviados + 1 });
    }
    return true;
  };
}
