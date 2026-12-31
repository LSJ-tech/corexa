import { TEXTO_PROBLEMA_WHATSAPP, type ProblemaWhatsapp } from '@corexa/shared';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { cadaUnoEnSerie } from '../../lib/serie.js';
import { boton, logoDe, nota, paginaCorreo } from '../mensajeria/diseno.js';
import type { CorreoSimple } from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { contextoDeSistema } from '../recordatorios/generar.js';

/**
 * La cuenta de WhatsApp de un gimnasio dejó de servir (diseño 2026-12-25, §6): se anota y se
 * avisa por correo a sus administradores, una vez por problema.
 */

const PROBLEMA_DE_CODIGO: ReadonlyMap<number, ProblemaWhatsapp> = new Map([
  [131042, 'pago'],
  [190, 'clave'],
]);

/** Los demás códigos de cuenta (131031, 368, 131048) son restricciones de Meta. */
export function problemaDeCuenta(codigo: number | null): ProblemaWhatsapp {
  return (codigo === null ? undefined : PROBLEMA_DE_CODIGO.get(codigo)) ?? 'restringida';
}

export interface DependenciasProblema {
  prisma: ClienteBD;
  canales: Pick<Canales, 'correo' | 'correoPermitido'>;
  appUrl: string;
  /** Para anotar el tipo de una falla del correo. */
  alFallar?: (error: unknown) => void;
}

/** A quién se le escribe sobre el WhatsApp de su gimnasio. */
export interface Destinatarios {
  gimnasio: string;
  administradores: { id: string; nombre: string; email: string }[];
}

export interface ProblemaNuevo extends Destinatarios {
  problema: ProblemaWhatsapp;
}

/** Lo que dice el correo: un problema de la cuenta o la conexión cortada. */
export interface AsuntoWhatsapp {
  /** Distingue un correo de otro en la clave de idempotencia. */
  motivo: 'problema' | 'corte';
  asunto: string;
  texto: string;
}

export function asuntoDeProblema(problema: ProblemaWhatsapp): AsuntoWhatsapp {
  return {
    motivo: 'problema',
    asunto: 'Tus avisos de WhatsApp no están saliendo',
    texto: TEXTO_PROBLEMA_WHATSAPP[problema],
  };
}

export const ASUNTO_DE_CORTE: AsuntoWhatsapp = {
  motivo: 'corte',
  asunto: 'Tu WhatsApp se desconectó',
  texto:
    'Tu número de WhatsApp se desconectó desde Meta. Vuelve a conectarlo en Configuración. Mientras tanto, los recordatorios por WhatsApp no salen; los correos siguen igual.',
};

export async function administradoresDe(tx: ClienteTx, gimnasioId: string): Promise<Destinatarios> {
  const { nombre } = await tx.gimnasio.findUniqueOrThrow({
    where: { id: gimnasioId },
    select: { nombre: true },
  });
  // El soporte de COREXA no recibe avisos.
  const administradores = await tx.usuario.findMany({
    where: { gimnasioId, rol: 'admin', activo: true, soporteDeId: null },
    select: { id: true, nombre: true, email: true },
    orderBy: { id: 'asc' },
  });
  return { gimnasio: nombre, administradores };
}

/** Marca la cuenta. Devuelve a quién avisar solo si el problema es nuevo o distinto. */
export async function marcarProblema(
  tx: ClienteTx,
  gimnasioId: string,
  problema: ProblemaWhatsapp,
  ahora: Date,
): Promise<ProblemaNuevo | null> {
  // Un solo UPDATE condicionado: de dos a la vez, solo uno avisa.
  const { count } = await tx.cuentaWhatsapp.updateMany({
    where: { gimnasioId, OR: [{ problema: null }, { problema: { not: problema } }] },
    data: { problema, problemaDesde: ahora, actualizadoEn: ahora },
  });
  return count === 0 ? null : { ...(await administradoresDe(tx, gimnasioId)), problema };
}

function correoDeAsunto(p: {
  gimnasio: string;
  nombre: string;
  asunto: AsuntoWhatsapp;
  appUrl: string;
}): Pick<CorreoSimple, 'asunto' | 'texto' | 'html'> {
  const saludo = `Hola ${p.nombre}, hay un problema con el WhatsApp de ${p.gimnasio}.`;
  const enlace = `${p.appUrl}/configuracion`;
  return {
    asunto: p.asunto.asunto,
    texto: [saludo, '', p.asunto.texto, '', enlace].join('\n'),
    html: paginaCorreo(
      {
        gimnasio: null,
        logoUrl: logoDe(p.appUrl),
        titular: 'Revisa tu WhatsApp',
        bajada: saludo,
      },
      [nota(p.asunto.texto), boton('Ir a Configuración', enlace)],
    ),
  };
}

/** El correo a los administradores. Va fuera de toda transacción y su falla no se propaga. */
export async function avisarAdministradores(
  deps: Omit<DependenciasProblema, 'prisma'>,
  nuevo: Destinatarios,
  asunto: AsuntoWhatsapp,
  ahora: Date,
): Promise<void> {
  const destinatarios = nuevo.administradores.filter(({ email }) =>
    deps.canales.correoPermitido(email),
  );
  await cadaUnoEnSerie(destinatarios, async (administrador) => {
    try {
      const envio = await deps.canales.correo.enviarCorreo({
        ...correoDeAsunto({
          gimnasio: nuevo.gimnasio,
          nombre: administrador.nombre,
          asunto,
          appUrl: deps.appUrl,
        }),
        destino: administrador.email,
        claveIdempotencia: `whatsapp-${asunto.motivo}:${administrador.id}:${String(ahora.getTime())}`,
      });
      if (!envio.ok) deps.alFallar?.(new Error('No se pudo enviar el aviso del problema.'));
    } catch (error) {
      deps.alFallar?.(error);
    }
  });
}

/**
 * Marca la cuenta y, solo si el problema es nuevo o distinto, manda el correo. El correo va
 * fuera de la transacción y su falla no llega a quien envía los avisos.
 */
export async function anotarProblema(
  deps: DependenciasProblema,
  gimnasioId: string,
  problema: ProblemaWhatsapp,
  ahora: Date,
): Promise<void> {
  const nuevo = await enContexto(deps.prisma, contextoDeSistema(gimnasioId), (tx) =>
    marcarProblema(tx, gimnasioId, problema, ahora),
  );
  if (nuevo !== null) await avisarAdministradores(deps, nuevo, asuntoDeProblema(problema), ahora);
}
