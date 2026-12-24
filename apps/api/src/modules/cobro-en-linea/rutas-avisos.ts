import { CODIGOS_ERROR } from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { ClienteBD } from '../../lib/db/index.js';
import { ErrorApp, noAutenticado } from '../../lib/errores.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { refrescarPorAviso } from '../cobro-automatico/sincronizar.js';
import { propiedad } from '../mensajeria/canal.js';
import { confirmarPorAviso, ID_DE_PAGO } from './confirmar.js';
import { verificarFirma } from './firma.js';
import { ErrorProveedorPagos, type ProveedorPagos } from './proveedor.js';

/** Holgado: Mercado Pago avisa desde pocas IP y reintenta, y no hay que frenarlo. */
export const LIMITE_AVISOS = { max: 600, timeWindow: '1 minute' } as const;

function texto(valor: unknown): string | undefined {
  if (typeof valor === 'string' && valor !== '') return valor;
  return typeof valor === 'number' && Number.isFinite(valor) ? String(valor) : undefined;
}

/** El cuerpo si es JSON; si no, nada: el aviso también trae sus datos en la URL. */
function leerJson(cuerpo: string): unknown {
  try {
    return JSON.parse(cuerpo) as unknown;
  } catch {
    return null;
  }
}

/** De qué se trata el aviso y sobre qué id, en el formato nuevo (`data.id`) o el antiguo. */
export function leerAviso(request: FastifyRequest): {
  tema: string | undefined;
  id: string | undefined;
} {
  const consulta = (campo: string) => texto(propiedad(request.query, campo));
  const cuerpo = (campo: string) => texto(propiedad(request.body, campo));
  const tema = consulta('type') ?? consulta('topic') ?? cuerpo('type') ?? cuerpo('topic');
  const id =
    consulta('data.id') ??
    texto(propiedad(propiedad(request.body, 'data'), 'id')) ??
    (consulta('topic') === 'payment' ? consulta('id') : undefined);
  return { tema, id };
}

/** El proveedor no respondió o no está disponible: Mercado Pago repite el aviso. */
export const avisarMasTarde = () =>
  new ErrorApp(503, CODIGOS_ERROR.ERROR_INTERNO, 'Intenta de nuevo más tarde.');

/** Rechaza una firma que no cuadra. Sin secreto o sin cabecera de firma no hay qué comprobar. */
export function exigirFirma(
  secreto: string | undefined,
  request: FastifyRequest,
  id: string | undefined,
): void {
  const cabecera = request.headers['x-signature'];
  if (secreto === undefined || cabecera === undefined) return;
  const solicitud = request.headers['x-request-id'];
  const valida =
    typeof cabecera === 'string' &&
    verificarFirma({
      cabeceraFirma: cabecera,
      requestId: typeof solicitud === 'string' ? solicitud : '',
      dataId: id ?? '',
      secreto,
    });
  if (!valida) throw noAutenticado('Solicitud no permitida.');
}

/**
 * Solo en el plugin que lo pide: sea cual sea el formato del aviso, se responde y no un 400 o 415.
 */
export function aceptarCualquierContenido(instancia: FastifyInstance): void {
  instancia.removeAllContentTypeParsers();
  instancia.addContentTypeParser('*', { parseAs: 'string' }, (_request, cuerpo, hecho) => {
    hecho(null, leerJson(String(cuerpo)));
  });
}

/**
 * El aviso de Mercado Pago de que un pago, una suscripción o un cargo de suscripción cambió. Es público y no trae Origin ni sesión. No se
 * le cree a su contenido: solo da un id (de pago, de suscripción o de cargo) que se consulta al proveedor. Por eso un aviso
 * sin firma se procesa igual, y con un código desconocido responde lo mismo sin hacer nada.
 * Responde 200 cuando no hay nada que hacer o el proveedor rechaza la consulta; si algo falló y
 * repetir puede servir, 5xx. Con el cobro apagado en la instalación responde 503 a todo aviso de
 * un pago, para que Mercado Pago lo repita. No se registra el cuerpo del aviso.
 */
export function rutasAvisosCobro(
  prisma: ClienteBD,
  proveedor: ProveedorPagos | null,
  config: Config,
) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    aceptarCualquierContenido(instancia);
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.post(
      '/avisos/:codigoAviso',
      {
        config: {
          publica: true,
          rateLimit: { ...LIMITE_AVISOS, max: LIMITE_AVISOS.max * config.FACTOR_LIMITES_AUTH },
        },
        schema: {
          params: z.object({ codigoAviso: z.string().max(64) }),
          response: { 200: z.object({ recibido: z.literal(true) }) },
        },
      },
      async (request) => {
        const recibido = { recibido: true } as const;
        const { tema, id } = leerAviso(request);
        exigirFirma(config.MP_WEBHOOK_SECRET, request, id);
        const esSuscripcion = tema === 'subscription_preapproval';
        // Un cargo de una suscripción (cobro automático): el id es el del cargo, no el del pago.
        const esCargo = tema === 'subscription_authorized_payment';
        const sirve = tema === 'payment' || esSuscripcion || esCargo;
        if (!sirve || id === undefined || !ID_DE_PAGO.test(id)) return recibido;
        // Apagado no se puede consultar el pago: con un 200 el aviso se perdería.
        if (proveedor === null) throw avisarMasTarde();
        try {
          const deps = { prisma, proveedor, config, ahora: new Date() };
          const { codigoAviso } = request.params;
          if (esSuscripcion) {
            // Una suscripción cambió de estado: se consulta a Mercado Pago, no se le cree al aviso.
            await refrescarPorAviso(deps, { codigoAviso, proveedorSuscripcionId: id });
          } else {
            await confirmarPorAviso(deps, { codigoAviso, pagoProveedorId: id, cargo: esCargo });
          }
        } catch (error) {
          // Un error inesperado (base caída, falla al aplicar) sigue al manejador central, que
          // responde 500 sin detalles: Mercado Pago vuelve a avisar y aplicar dos veces no se puede.
          if (!(error instanceof ErrorProveedorPagos)) throw error;
          if (error.transitorio) throw avisarMasTarde();
          // Un rechazo definitivo del proveedor no mejora al repetir.
          request.log.error(
            { tipo: tipoDeError(error) },
            'no se pudo procesar el aviso de pago en línea',
          );
        }
        return recibido;
      },
    );

    listo();
  };
}
