import { esquemaCancelarAutomatico, esquemaParamId, esquemaSocioDetalle } from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { detalleExistente } from '../socios/detalle.js';
import { cancelarDelSocio, tocadasEn } from './cancelacion.js';

/**
 * El cobro automático de un socio desde su ficha. Cancelarlo lo hacen el administrador y el staff
 * (`pagos.anular`, como anular un pago); el entrenador solo lo ve.
 */
export function rutasCobroAutomaticoSocio(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.post(
      '/:id/cobro-automatico/cancelar',
      {
        preHandler: requierePermiso('pagos.anular'),
        schema: {
          params: esquemaParamId,
          body: esquemaCancelarAutomatico,
          response: { 200: z.object({ socio: esquemaSocioDetalle }) },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { gimnasioId, usuarioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        let tocadas: string[] = [];
        const socio = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          // Primero se comprueba que el socio es de este gimnasio (404 si no): RLS lo esconde.
          const antes = await detalleExistente(tx, request.params.id);
          // Cancelar dos veces no es un error: la segunda no encuentra nada vigente.
          await cancelarDelSocio(tx, antes.id, 'gimnasio', new Date(), usuarioId);
          tocadas = tocadasEn(tx);
          return detalleExistente(tx, antes.id);
        });
        // Ya confirmado: Mercado Pago nunca se llama dentro de una transacción. Si no responde, la
        // suscripción queda `desalineada` y la tarea programada la cancela allá.
        app.sincronizarSuscripciones(gimnasioId, tocadas);
        return { socio };
      },
    );

    listo();
  };
}
