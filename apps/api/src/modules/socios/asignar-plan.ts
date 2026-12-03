import {
  ACCIONES_AUDITORIA,
  esquemaAsignarPlan,
  esquemaParamId,
  esquemaSocioDetalle,
  fechaADate,
  diaDe,
  diaPagoPara,
  vencimientoInicial,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, esViolacionDeUnicidad, type ClienteBD } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, noEncontrado, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { detalleExistente } from './detalle.js';

const MENSAJE_CON_PLAN = 'Este socio ya tiene un plan vigente.';

/**
 * Da un plan a un socio que no tiene ninguno (por ejemplo, un inactivo importado sin
 * plan). El vencimiento es el inicio más la duración, como en el alta.
 */
export function rutasAsignarPlan(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.post(
      '/:id/membresia',
      {
        preHandler: requierePermiso('membresias.gestionar'),
        schema: {
          params: esquemaParamId,
          body: esquemaAsignarPlan,
          response: { 201: z.object({ socio: esquemaSocioDetalle }) },
        },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const { id } = request.params;
        const { planId, inicio } = request.body;
        try {
          const socio = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            const existe = await tx.socio.findUnique({
              where: { id, eliminadoEn: null },
              select: { id: true },
            });
            if (existe === null) throw noEncontrado('No encontramos ese socio.');
            const vigente = await tx.membresia.findFirst({
              where: { socioId: id, estado: { not: 'terminada' } },
              select: { id: true },
            });
            if (vigente !== null) throw conflicto(MENSAJE_CON_PLAN);
            const plan = await tx.plan.findUnique({ where: { id: planId } });
            if (plan === null || !plan.activo) {
              throw errorDeValidacion([{ campo: 'planId', mensaje: 'Elige un plan activo.' }]);
            }
            const vencimiento = vencimientoInicial(inicio, plan);
            const nueva = await tx.membresia.create({
              data: {
                gimnasioId,
                socioId: id,
                planId,
                creadoPorId: usuarioId,
                inicio: fechaADate(inicio),
                vencimiento: fechaADate(vencimiento),
                diaPago: diaPagoPara(plan, diaDe(inicio), vencimiento),
              },
            });
            await registrarAuditoria(tx, {
              gimnasioId,
              usuarioId,
              accion: ACCIONES_AUDITORIA.MEMBRESIA_CREAR,
              entidad: 'membresia',
              entidadId: nueva.id,
              datos: { socioId: id, planId, inicio, vencimiento },
            });
            return detalleExistente(tx, id);
          });
          return await reply.status(201).send({ socio });
        } catch (error) {
          // Dos a la vez: la base permite una sola membresía vigente por socio.
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_CON_PLAN);
          throw error;
        }
      },
    );

    listo();
  };
}
