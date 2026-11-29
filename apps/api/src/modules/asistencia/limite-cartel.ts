const VENTANA_MS = 15 * 60_000;

/**
 * Cupo del cartel: cuántos RUT distintos puede marcar una IP cada 15 minutos. Repetir el
 * mismo no gasta cupo, para que los reintentos de un socio no dejen fuera a los demás que
 * comparten el wifi. En memoria: la API corre en una sola instancia.
 */
export function crearLimiteDeRut(maximo: number) {
  const porIp = new Map<string, { desde: number; ruts: Set<string> }>();

  return (ip: string, rut: string, ahora: number): boolean => {
    // Las ventanas vencidas se descartan para que la memoria no crezca.
    for (const [clave, ventana] of porIp) {
      if (ahora - ventana.desde >= VENTANA_MS) porIp.delete(clave);
    }
    const ventana = porIp.get(ip) ?? { desde: ahora, ruts: new Set<string>() };
    porIp.set(ip, ventana);
    if (!ventana.ruts.has(rut) && ventana.ruts.size >= maximo) return false;
    ventana.ruts.add(rut);
    return true;
  };
}
