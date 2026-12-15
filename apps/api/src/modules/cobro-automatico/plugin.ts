import type { FastifyInstance } from 'fastify';
import type { Config } from '../../config/env.js';
import type { ClienteBD } from '../../lib/db/index.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import type { ProveedorPagos } from '../cobro-en-linea/proveedor.js';
import { sincronizarPendientes } from './alinear.js';

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * Después de confirmar un cambio que toca las suscripciones de cobro automático: lleva a
     * Mercado Pago lo que quedó desalineado en el gimnasio. Nunca lanza: una falla del proveedor
     * no deshace el cambio ni hace fallar la respuesta (la tarea programada lo reintenta).
     */
    sincronizarSuscripciones(gimnasioId: string | null): Promise<void>;
  }
}

/** Deja `app.sincronizarSuscripciones` disponible para todas las rutas registradas después. */
export function decorarSincronizacion(
  app: FastifyInstance,
  deps: {
    prisma: ClienteBD;
    proveedor: ProveedorPagos | null;
    config: Pick<Config, 'MP_CLAVE_CIFRADO' | 'API_URL' | 'APP_URL'>;
  },
): void {
  const { prisma, proveedor, config } = deps;
  app.decorate('sincronizarSuscripciones', async (gimnasioId: string | null): Promise<void> => {
    // Sin servicio de pagos no hay a quién llevarle nada.
    if (gimnasioId === null || proveedor === null || config.MP_CLAVE_CIFRADO === undefined) return;
    try {
      await sincronizarPendientes(
        {
          prisma,
          proveedor,
          config,
          ahora: new Date(),
          alFallar: (error) => {
            app.log.error(
              { tipo: tipoDeError(error) },
              'no se pudo sincronizar el cobro automático',
            );
          },
        },
        gimnasioId,
      );
    } catch (error) {
      app.log.error({ tipo: tipoDeError(error) }, 'falló la sincronización del cobro automático');
    }
  });
}
