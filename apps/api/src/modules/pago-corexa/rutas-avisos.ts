import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { ClienteBD } from '../../lib/db/index.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { ID_DE_PAGO } from '../cobro-en-linea/confirmar.js';
import { ErrorProveedorPagos, type ProveedorPagos } from '../cobro-en-linea/proveedor.js';
import {
  aceptarCualquierContenido,
  avisarMasTarde,
  exigirFirma,
  leerAviso,
  LIMITE_AVISOS,
} from '../cobro-en-linea/rutas-avisos.js';
import { confirmarPorAvisoCorexa } from './confirmar.js';

/**
 * El aviso de Mercado Pago de que cambió un pago de la mensualidad de COREXA. Como el de los
 * socios: público, sin sesión ni Origin, no se le cree a su contenido (solo da un número de pago
 * que se consulta) y con un código desconocido responde lo mismo sin hacer nada. 200 cuando no
 * hay nada que hacer o el proveedor rechaza la consulta; 5xx si repetir puede servir (también con
 * la cuenta conectada pero sin un token utilizable). No se registra el cuerpo del aviso.
 */
export function rutasAvisosPagoCorexa(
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
        if (tema !== 'payment' || id === undefined || !ID_DE_PAGO.test(id)) return recibido;
        // Apagado no se puede consultar el pago: con un 200 el aviso se perdería.
        if (proveedor === null) throw avisarMasTarde();
        try {
          const resultado = await confirmarPorAvisoCorexa(
            { prisma, proveedor, config, ahora: new Date() },
            { codigoAviso: request.params.codigoAviso, pagoProveedorId: id },
          );
          if (resultado === 'sin_consulta') throw avisarMasTarde();
        } catch (error) {
          // Un error inesperado sigue al manejador central (500): Mercado Pago vuelve a avisar.
          if (!(error instanceof ErrorProveedorPagos)) throw error;
          if (error.transitorio) throw avisarMasTarde();
          request.log.error({ tipo: tipoDeError(error) }, 'no se pudo procesar el aviso de COREXA');
        }
        return recibido;
      },
    );

    listo();
  };
}
