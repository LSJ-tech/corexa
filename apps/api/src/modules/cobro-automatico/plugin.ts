import type { FastifyInstance } from 'fastify';
import type { Config } from '../../config/env.js';
import type { ClienteBD } from '../../lib/db/index.js';
import { tipoDeError, type SegundoPlano } from '../../lib/segundo-plano.js';
import type { ProveedorPagos } from '../cobro-en-linea/proveedor.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { MAXIMO_SINCRONIZADAS_POR_RUTA, sincronizarPendientes } from './alinear.js';
import { enviarAvisos } from './avisos.js';

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * Después de confirmar un cambio que tocó suscripciones de cobro automático, en segundo plano y
     * sin demorar la respuesta: manda al socio los avisos que correspondan (subida de monto,
     * reinscripción) y lleva a Mercado Pago esas suscripciones (`ids`, hasta
     * `MAXIMO_SINCRONIZADAS_POR_RUTA`). Los avisos van primero: un monto más alto solo rige una vez
     * enviado el correo. Todo lo demás que quede pendiente lo termina la tarea programada. Nunca
     * lanza: una falla del proveedor o del correo no deshace el cambio (la tarea la reintenta).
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
    canales: Pick<Canales, 'correo' | 'correoPermitido'>;
  },
): void {
  const { prisma, proveedor, config, segundoPlano, canales } = deps;
  app.decorate(
    'sincronizarSuscripciones',
    (gimnasioId: string | null, ids: readonly string[]): void => {
      // Sin servicio de pagos, o sin nada tocado, no hay a quién llevarle nada.
      if (gimnasioId === null || proveedor === null || config.MP_CLAVE_CIFRADO === undefined)
        return;
      if (ids.length === 0) return;
      // Los avisos van con todo lo que se tocó (no llaman a Mercado Pago); la sincronización, solo
      // con las primeras: el resto lo termina la tarea.
      const paraSincronizar = ids.slice(0, MAXIMO_SINCRONIZADAS_POR_RUTA);
      const alFallar = (error: unknown) => {
        app.log.error({ tipo: tipoDeError(error) }, 'no se pudo sincronizar el cobro automático');
      };
      const avisar = async () => {
        try {
          await enviarAvisos(
            {
              prisma,
              canales,
              config,
              ahora: new Date(),
              alFallar: (error) => {
                app.log.error({ tipo: tipoDeError(error) }, 'no se pudo avisar al socio');
              },
            },
            gimnasioId,
            ids,
          );
        } catch (error) {
          // Nunca impide sincronizar: la tarea reintenta los avisos que no salieron.
          app.log.error({ tipo: tipoDeError(error) }, 'no se pudo avisar al socio');
        }
      };
      segundoPlano.lanzar(
        async () => {
          await avisar();
          const alineadas = await sincronizarPendientes(
            { prisma, proveedor, config, ahora: new Date(), alFallar },
            gimnasioId,
            { ids: paraSincronizar },
          );
          // Sincronizar puede anotar una subida nueva (una inscripción que Mercado Pago ya tenía
          // autorizada): su correo sale ahora, sin esperar a la tarea.
          await avisar();
          return alineadas;
        },
        (tipo) => {
          app.log.error({ tipo }, 'falló la sincronización del cobro automático');
        },
      );
    },
  );
}
