import {
  ACCIONES_AUDITORIA,
  esquemaParamId,
  esquemaPrecioEspecial,
  esquemaSocioDetalle,
  type DatosPrecioEspecial,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { conflicto, noEncontrado, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe, type Identidad } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { detalleExistente } from './detalle.js';

/** Pone (o quita, con null) el precio especial de la membresía vigente, y lo audita. */
function cambiarPrecio(
  prisma: ClienteBD,
  identidad: Identidad,
  socioId: string,
  nuevo: DatosPrecioEspecial | null,
) {
  const { usuarioId, gimnasioId } = identidad;
  if (gimnasioId === null) throw prohibido();
  return enContexto(prisma, contextoDe(identidad), async (tx) => {
    const socio = await tx.socio.findUnique({
      where: { id: socioId, eliminadoEn: null },
      select: { id: true },
    });
    if (socio === null) throw noEncontrado('No encontramos ese socio.');
    const membresia = await tx.membresia.findFirst({
      where: { socioId, estado: { not: 'terminada' } },
    });
    if (membresia === null) throw conflicto('Este socio no tiene un plan vigente.');
    const antes =
      membresia.precioEspecial === null
        ? null
        : { monto: membresia.precioEspecial, motivo: membresia.motivoPrecioEspecial };
    await tx.membresia.update({
      where: { id: membresia.id },
      data: {
        precioEspecial: nuevo?.monto ?? null,
        motivoPrecioEspecial: nuevo?.motivo ?? null,
      },
    });
    await registrarAuditoria(tx, {
      gimnasioId,
      usuarioId,
      accion: ACCIONES_AUDITORIA.PRECIO_ESPECIAL,
      entidad: 'membresia',
      entidadId: membresia.id,
      datos: { antes, despues: nuevo },
    });
    return { socio: await detalleExistente(tx, socioId) };
  });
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
        cambiarPrecio(prisma, identidadDe(request), request.params.id, request.body),
    );

    app.delete(
      '/:id/precio-especial',
      { preHandler: permiso, schema: { params: esquemaParamId, response: { 200: respuesta } } },
      async (request) => cambiarPrecio(prisma, identidadDe(request), request.params.id, null),
    );

    listo();
  };
}
