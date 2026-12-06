import {
  AVISO_SOLICITUD,
  PERMISO_DE_SOLICITUD,
  ROLES_DE_GIMNASIO,
  tienePermiso,
  VENCIMIENTO_SOLICITUD_MINUTOS,
  type Rol,
  type TipoSolicitud,
} from '@corexa/shared';
import { enContexto, type ClienteBD, type ContextoBD } from '../../lib/db/index.js';
import { enSerie } from '../../lib/serie.js';
import type { Canales } from '../mensajeria/fabrica.js';
import type { OpcionesPush } from './canal-push.js';
import { armarCorreoDeAviso } from './texto-correo.js';

/**
 * Avisa que llegó una solicitud (diseño 2026-12-05, etapa 2). Corre después de guardarla y nunca
 * la bloquea: cada falla se cuenta y se sigue. Los textos son fijos y genéricos; los registros no
 * guardan el endpoint ni las claves de un aparato.
 */

/** Roles del gimnasio que pueden resolver una solicitud de este tipo. */
export function rolesQueResuelven(tipo: TipoSolicitud): Rol[] {
  return ROLES_DE_GIMNASIO.filter(
    (rol) =>
      tienePermiso(rol, 'solicitudes.resolver') && tienePermiso(rol, PERMISO_DE_SOLICITUD[tipo]),
  );
}

/** Un ingreso espera en la puerta: urgente y de vida corta. Anular un pago puede esperar. */
function opcionesDe(tipo: TipoSolicitud): OpcionesPush {
  return {
    vigenciaSegundos: VENCIMIENTO_SOLICITUD_MINUTOS[tipo] * 60,
    urgencia: tipo === 'autorizar_ingreso' ? 'high' : 'normal',
  };
}

/** El correo de respaldo es solo para lo que puede esperar un rato: no para un ingreso. */
function tieneCorreoDeRespaldo(tipo: TipoSolicitud): boolean {
  return tipo !== 'autorizar_ingreso';
}

interface Destinatario {
  id: string;
  email: string;
  aparatos: { id: string; endpoint: string; p256dh: string; auth: string }[];
}

export interface ResumenDeAvisos {
  push: number;
  /** Envíos que el servicio de push no aceptó (incluye los aparatos caducados). */
  fallidos: number;
  correos: number;
  caducadas: number;
  /** Solo los códigos de las fallas ("estado 403"): nunca la dirección ni las claves. */
  codigos: string[];
}

interface Pedido {
  prisma: ClienteBD;
  canales: Canales;
  contexto: ContextoBD;
  urlPanel: string;
  solicitud: { id: string; tipo: TipoSolicitud; solicitanteId: string };
}

function leerDestinatarios(pedido: Pedido): Promise<Destinatario[]> {
  const { prisma, contexto, solicitud } = pedido;
  return enContexto(prisma, contexto, (tx) =>
    tx.usuario.findMany({
      where: {
        activo: true,
        soporteDeId: null,
        id: { not: solicitud.solicitanteId },
        rol: { in: rolesQueResuelven(solicitud.tipo) },
      },
      select: {
        id: true,
        email: true,
        suscripcionesPush: {
          where: { activa: true },
          select: { id: true, endpoint: true, p256dh: true, auth: true },
        },
      },
    }),
  ).then((usuarios) =>
    usuarios.map((u) => ({ id: u.id, email: u.email, aparatos: u.suscripcionesPush })),
  );
}

function desactivarAparatos(pedido: Pedido, ids: string[]): Promise<void> {
  if (ids.length === 0) return Promise.resolve();
  const { prisma, contexto } = pedido;
  return enContexto(prisma, contexto, async (tx) => {
    await tx.suscripcionPush.updateMany({
      where: { id: { in: ids } },
      data: { activa: false, actualizadaEn: new Date() },
    });
  });
}

/** Un push a cada aparato. Devuelve cuántos aceptó el servicio y anota las fallas. */
async function enviarPush(
  pedido: Pedido,
  aparatos: Destinatario['aparatos'],
  resumen: ResumenDeAvisos,
  caducadas: string[],
): Promise<number> {
  const opciones = opcionesDe(pedido.solicitud.tipo);
  let aceptados = 0;
  await enSerie(aparatos, async (aparato) => {
    const resultado = await pedido.canales.push
      .enviar(aparato, AVISO_SOLICITUD, opciones)
      // Una excepción del canal es una falla más: no se registra nada que lleve el aparato.
      .catch(() => ({ ok: false as const, caducada: false, error: 'falla del canal' }));
    if (resultado.ok) {
      aceptados += 1;
      resumen.push += 1;
    } else {
      resumen.fallidos += 1;
      resumen.codigos.push(resultado.error);
      if (resultado.caducada) caducadas.push(aparato.id);
    }
    return true;
  });
  return aceptados;
}

/** El correo de respaldo a una persona. Devuelve si salió. */
async function enviarRespaldo(pedido: Pedido, destinatario: Destinatario): Promise<boolean> {
  const { canales, solicitud, urlPanel } = pedido;
  if (!canales.correoPermitido(destinatario.email)) return false;
  const enviado = await canales.correo
    .enviarCorreo({
      destino: destinatario.email,
      ...armarCorreoDeAviso(urlPanel),
      claveIdempotencia: `solicitud-${solicitud.id}-${destinatario.id}`,
    })
    .catch(() => ({ ok: false as const }));
  return enviado.ok;
}

/**
 * Un push por aparato activo de quien resuelve, y un correo a quien no recibió ninguno (porque no
 * tiene aparatos o porque todos fallaron; no para un ingreso). Con los avisos del celular apagados
 * nadie tiene un aparato que sirva: el correo sale a todos. Un aparato que el servicio de push da por inexistente queda inactivo.
 */
export async function avisarSolicitudNueva(pedido: Pedido): Promise<ResumenDeAvisos> {
  const { canales, solicitud } = pedido;
  const resumen: ResumenDeAvisos = { push: 0, fallidos: 0, correos: 0, caducadas: 0, codigos: [] };
  const destinatarios = await leerDestinatarios(pedido);
  const pushEncendido = canales.push.modo !== 'apagado';
  const caducadas: string[] = [];

  await enSerie(destinatarios, async (destinatario) => {
    const aparatos = pushEncendido ? destinatario.aparatos : [];
    const aceptados = await enviarPush(pedido, aparatos, resumen, caducadas);
    // El respaldo es para quien no se enteró por el celular: sin aparatos, o con todos caídos.
    const falta = aceptados === 0 && tieneCorreoDeRespaldo(solicitud.tipo);
    if (falta && (await enviarRespaldo(pedido, destinatario))) resumen.correos += 1;
    return true;
  });

  await desactivarAparatos(pedido, caducadas);
  resumen.caducadas = caducadas.length;
  return resumen;
}
