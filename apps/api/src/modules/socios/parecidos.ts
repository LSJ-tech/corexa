import {
  coincidenciasEntre,
  mensajeParecidos,
  type DatosDePersona,
  type SocioParecido,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, socioParecido } from '../../lib/errores.js';

export const MENSAJE_RUT_REPETIDO = 'Ya existe un socio con ese RUT en este gimnasio.';

/** Cuántos parecidos se muestran como máximo. */
const MAXIMO_PARECIDOS = 5;

/** Primero los que más coinciden, después los activos, después por nombre y apellido. */
function enOrden(a: SocioParecido, b: SocioParecido): number {
  return (
    b.coincide.length - a.coincide.length ||
    Number(b.activo) - Number(a.activo) ||
    a.nombre.localeCompare(b.nombre, 'es') ||
    a.apellido.localeCompare(b.apellido, 'es')
  );
}

/**
 * Lee una vez los socios no eliminados del gimnasio del contexto y entrega la búsqueda de los
 * parecidos a una persona, sin volver a la base.
 */
export async function buscadorDeParecidos(
  tx: ClienteTx,
): Promise<(persona: DatosDePersona) => SocioParecido[]> {
  const socios = await tx.socio.findMany({
    where: { eliminadoEn: null },
    select: {
      id: true,
      rut: true,
      rutPendiente: true,
      nombre: true,
      apellido: true,
      telefono: true,
      email: true,
      activo: true,
      membresias: {
        where: { estado: { not: 'terminada' } },
        select: { plan: { select: { nombre: true } } },
        take: 1,
      },
    },
  });
  return (persona) =>
    socios
      .flatMap((socio) => {
        const coincide = coincidenciasEntre(persona, socio);
        if (coincide.length === 0) return [];
        return [
          {
            id: socio.id,
            nombre: socio.nombre,
            apellido: socio.apellido,
            // El RUT provisorio no sale de la base.
            rut: socio.rutPendiente ? null : socio.rut,
            activo: socio.activo,
            plan: socio.membresias[0]?.plan.nombre ?? null,
            coincide,
          },
        ];
      })
      .sort(enOrden)
      .slice(0, MAXIMO_PARECIDOS);
}

/**
 * Antes de inscribir: un RUT que ya es de un socio no se repite, y si hay socios parecidos hay que
 * confirmar que es otra persona. Devuelve los ids de los parecidos confirmados.
 */
export async function exigirSinParecidos(
  tx: ClienteTx,
  persona: DatosDePersona & { rut: string },
  confirmado: boolean,
): Promise<string[]> {
  const conEseRut = await tx.socio.findFirst({
    where: { rut: persona.rut },
    select: { id: true },
  });
  if (conEseRut !== null) throw conflicto(MENSAJE_RUT_REPETIDO);
  const parecidos = (await buscadorDeParecidos(tx))(persona);
  if (parecidos.length > 0 && !confirmado) throw socioParecido(mensajeParecidos(parecidos));
  return parecidos.map((p) => p.id);
}
