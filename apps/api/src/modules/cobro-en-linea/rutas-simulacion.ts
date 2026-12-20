import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { noEncontrado } from '../../lib/errores.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import type { ProveedorPagosFake } from './fake.js';

/**
 * Solo para las pruebas de punta a punta: hace de "el socio pagó" (o "inscribió su tarjeta") en el
 * proveedor simulado, que vive en la memoria de la API y el navegador no puede alcanzar de otra
 * forma. `app.ts` la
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

    // El socio inscribió su tarjeta en Mercado Pago: la suscripción pendiente queda autorizada. Como
    // con los pagos, Corexa se entera después (al volver el socio, por el aviso o por la tarea).
    app.post(
      '/suscripciones/autorizar',
      {
        config: { publica: true },
        schema: {
          body: z.object({ suscripcionId: z.string().max(80) }),
          response: { 200: z.object({ urlVuelta: z.string() }) },
        },
      },
      (request) => {
        const guardada = proveedor.suscripciones.get(request.body.suscripcionId);
        if (guardada === undefined) throw noEncontrado('No hay esa suscripción.');
        proveedor.autorizar(guardada.id);
        return { urlVuelta: guardada.datos.urlVuelta };
      },
    );

    // Mercado Pago cobró un periodo de la suscripción: el pago aprobado queda en el proveedor y Corexa
    // se entera después (por el aviso del cargo o por la tarea), como con un cargo de verdad. Devuelve
    // el id del cargo (en el simulado es el del pago) para avisar con él.
    app.post(
      '/suscripciones/cobrar',
      {
        config: { publica: true },
        schema: {
          body: z.object({ suscripcionId: z.string().max(80) }),
          response: { 200: z.object({ cargoId: z.string() }) },
        },
      },
      (request) => {
        if (!proveedor.suscripciones.has(request.body.suscripcionId)) {
          throw noEncontrado('No hay esa suscripción.');
        }
        const pago = proveedor.simularCargo(request.body.suscripcionId, { estado: 'aprobado' });
        return { cargoId: pago.id };
      },
    );

    listo();
  };
}
