import type { FastifyInstance } from 'fastify';
import type { Config } from '../../config/env.js';
import type { ClienteBD } from '../../lib/db/index.js';
import { tipoDeError, type SegundoPlano } from '../../lib/segundo-plano.js';
import type { ProveedorPagos } from '../cobro-en-linea/proveedor.js';
import { MAXIMO_SINCRONIZADAS_POR_RUTA, sincronizarPendientes } from './alinear.js';

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * Después de confirmar un cambio que tocó suscripciones de cobro automático: lleva a Mercado Pago
     * esas (`ids`, hasta `MAXIMO_SINCRONIZADAS_POR_RUTA`), en segundo plano, sin demorar la
     * respuesta. Todo lo demás que quede desalineado lo termina la tarea programada. Nunca lanza: una
     * falla del proveedor no deshace el cambio (la tarea la reintenta).
     */
    sincronizarSuscripciones(gimnasioId: string | null, ids: readonly string[]): void;
  }
}

/** Deja `app.sincronizarSuscripciones` disponible para todas las rutas registradas después. */
export function decorarSincronizacion(
  app: FastifyInstance,
  deps: {
    prisma: ClienteBD;
    proveedor: ProveedorPagos | null;
    config: Pick<Config, 'MP_CLAVE_CIFRADO' | 'API_URL' | 'APP_URL'>;
    segundoPlano: SegundoPlano;
  },
): void {
  const { prisma, proveedor, config, segundoPlano } = deps;
  app.decorate(
    'sincronizarSuscripciones',
    (gimnasioId: string | null, ids: readonly string[]): void => {
      // Sin servicio de pagos, o sin nada tocado, no hay a quién llevarle nada.
      if (gimnasioId === null || proveedor === null || config.MP_CLAVE_CIFRADO === undefined)
        return;
      if (ids.length === 0) return;
      segundoPlano.lanzar(
        () =>
          sincronizarPendientes(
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
            { ids: ids.slice(0, MAXIMO_SINCRONIZADAS_POR_RUTA) },
          ),
        (tipo) => {
          app.log.error({ tipo }, 'falló la sincronización del cobro automático');
        },
      );
    },
  );
}
