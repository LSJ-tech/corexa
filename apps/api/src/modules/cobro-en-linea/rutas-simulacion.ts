import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { noEncontrado } from '../../lib/errores.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import type { ProveedorPagosFake } from './fake.js';

/**
 * Solo para las pruebas de punta a punta: hace de "el socio pagó" en el proveedor simulado, que
 * vive en la memoria de la API y el navegador no puede alcanzar de otra forma. `app.ts` la
 * registra únicamente con `NODE_ENV=test` y `PAGOS_MODO=fake`; en cualquier otra configuración
 * no existe (404). No aplica nada: el cobro se confirma después, como con Mercado Pago.
 */
export function rutasSimulacionPagos(proveedor: ProveedorPagosFake) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.post(
      '/pagos/aprobar',
      {
        config: { publica: true },
        schema: {
          body: z.object({ preferenciaId: z.string().max(80) }),
          response: { 200: z.object({ referencia: z.string(), urlVuelta: z.string() }) },
        },
      },
      (request) => {
        const preferencia = proveedor.preferencias.findLast(
          (p) => p.preferenciaId === request.body.preferenciaId,
        );
        if (preferencia === undefined) throw noEncontrado('No hay esa preferencia.');
        proveedor.aprobar(preferencia.referencia);
        return { referencia: preferencia.referencia, urlVuelta: preferencia.urlVuelta };
      },
    );

    listo();
  };
}
