import {
  esquemaParamId,
  esquemaPrecioEspecial,
  esquemaSocioDetalle,
  type DatosPrecioEspecial,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe, type Identidad } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { tocadasEn } from '../cobro-automatico/cancelacion.js';
import { cambiarPrecioEspecial } from './acciones-membresia.js';
import { detalleExistente } from './detalle.js';

/** Pone (o quita, con null) el precio especial de la membresía vigente y devuelve al socio. */
async function cambiarPrecio(
  app: FastifyInstance,
  prisma: ClienteBD,
  identidad: Identidad,
  socioId: string,
  nuevo: DatosPrecioEspecial | null,
) {
  const { usuarioId, gimnasioId } = identidad;
  if (gimnasioId === null) throw prohibido();
  let tocadas: string[] = [];
  const respuesta = await enContexto(prisma, contextoDe(identidad), async (tx) => {
    await cambiarPrecioEspecial(tx, { socioId, gimnasioId, usuarioId, nuevo });
    tocadas = tocadasEn(tx);
    return { socio: await detalleExistente(tx, socioId) };
  });
  app.sincronizarSuscripciones(gimnasioId, tocadas);
  return respuesta;
}

/** Precio especial de un socio: solo quien gestiona los precios (admin). */
export function rutasPrecioEspecial(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const permiso = requierePermiso('planes.gestionar');
    const respuesta = z.object({ socio: esquemaSocioDetalle });

    app.put(
      '/:id/precio-especial',
      {
        preHandler: permiso,
        schema: {
          params: esquemaParamId,
          body: esquemaPrecioEspecial,
          response: { 200: respuesta },
        },
      },
      async (request) =>
        cambiarPrecio(app, prisma, identidadDe(request), request.params.id, request.body),
    );

    app.delete(
      '/:id/precio-especial',
      { preHandler: permiso, schema: { params: esquemaParamId, response: { 200: respuesta } } },
      async (request) => cambiarPrecio(app, prisma, identidadDe(request), request.params.id, null),
    );

    listo();
  };
}
