import { TEXTO_PROBLEMA_WHATSAPP, type ProblemaWhatsapp } from '@corexa/shared';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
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

function correoDeProblema(p: {
  gimnasio: string;
  nombre: string;
  texto: string;
  appUrl: string;
}): Pick<CorreoSimple, 'asunto' | 'texto' | 'html'> {
  const saludo = `Hola ${p.nombre}, hay un problema con el WhatsApp de ${p.gimnasio}.`;
  const enlace = `${p.appUrl}/configuracion`;
  return {
    asunto: 'Tus avisos de WhatsApp no están saliendo',
    texto: [saludo, '', p.texto, '', enlace].join('\n'),
    html: paginaCorreo(
      {
        gimnasio: null,
        logoUrl: logoDe(p.appUrl),
        titular: 'Revisa tu WhatsApp',
        bajada: saludo,
      },
      [nota(p.texto), boton('Ir a Configuración', enlace)],
    ),
  };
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
  const nuevo = await enContexto(deps.prisma, contextoDeSistema(gimnasioId), async (tx) => {
    // Un solo UPDATE condicionado: de dos envíos a la vez, solo uno avisa.
    const { count } = await tx.cuentaWhatsapp.updateMany({
      where: { gimnasioId, OR: [{ problema: null }, { problema: { not: problema } }] },
      data: { problema, problemaDesde: ahora, actualizadoEn: ahora },
    });
    if (count === 0) return null;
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
  });
  if (nuevo === null) return;

  const destinatarios = nuevo.administradores.filter(({ email }) =>
    deps.canales.correoPermitido(email),
  );
  await cadaUnoEnSerie(destinatarios, async (administrador) => {
    try {
      const envio = await deps.canales.correo.enviarCorreo({
        ...correoDeProblema({
          gimnasio: nuevo.gimnasio,
          nombre: administrador.nombre,
          texto: TEXTO_PROBLEMA_WHATSAPP[problema],
          appUrl: deps.appUrl,
        }),
        destino: administrador.email,
        claveIdempotencia: `whatsapp-problema:${administrador.id}:${String(ahora.getTime())}`,
      });
      if (!envio.ok) deps.alFallar?.(new Error('No se pudo enviar el aviso del problema.'));
    } catch (error) {
      deps.alFallar?.(error);
    }
  });
}
