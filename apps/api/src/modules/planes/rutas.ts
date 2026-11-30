import {
  ACCIONES_AUDITORIA,
  esquemaParamId,
  esquemaPlan,
  esquemaPlanEntrada,
  type DatosPlan,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  enContexto,
  esViolacionDeUnicidad,
  type ClienteBD,
  type ClienteTx,
} from '../../lib/db/index.js';
import { conflicto, noEncontrado, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { cambios, registrarAuditoria } from '../auditoria/registrar.js';

const MENSAJE_NOMBRE_REPETIDO = 'Ya existe un plan con ese nombre.';
const MENSAJE_PLAN_POR_MESES = 'Este plan dura meses. Recarga la página para editarlo.';

async function planConUso(tx: ClienteTx, id: string) {
  const plan = await tx.plan.findUnique({
    where: { id },
    include: { _count: { select: { membresias: { where: { estado: { not: 'terminada' } } } } } },
  });
  if (plan === null) return null;
  return {
    id: plan.id,
    nombre: plan.nombre,
    precio: plan.precio,
    duracionDias: plan.duracionDias,
    duracionMeses: plan.duracionMeses,
    visitasSemana: plan.visitasSemana,
    activo: plan.activo,
    membresiasVigentes: plan._count.membresias,
  };
}

/**
 * Lo que se guarda de un plan. Si no vienen los meses, se conservan los que tenía; en un
 * plan por meses los días son siempre 30 × meses.
 */
function aGuardar(entrada: DatosPlan, mesesActuales: number | null) {
  const meses = entrada.duracionMeses === undefined ? mesesActuales : entrada.duracionMeses;
  const duracionDias = meses === null ? entrada.duracionDias : meses * 30;
  return { ...entrada, duracionMeses: meses, duracionDias };
}

/**
 * Al pasar un plan de días a meses, cada membresía en curso toma como día de pago el de
 * su vencimiento.
 */
async function fijarDiaDePago(tx: ClienteTx, planId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE membresias
    SET dia_pago = EXTRACT(DAY FROM vencimiento), actualizado_en = now()
    WHERE plan_id = ${planId}::uuid AND estado <> 'terminada'`;
}

async function planExistente(tx: ClienteTx, id: string) {
  const plan = await planConUso(tx, id);
  if (plan === null) throw noEncontrado('No encontramos ese plan.');
  return plan;
}

/**
 * Planes del gimnasio. Admin crea, edita, activa y desactiva; staff solo los ve.
 * Un plan nunca se borra: se desactiva (las membresías existentes lo siguen usando).
 */
export function rutasPlanes(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const respuestaPlan = { 200: z.object({ plan: esquemaPlan }) };

    app.get(
      '/',
      {
        preHandler: requierePermiso('planes.ver'),
        schema: { response: { 200: z.object({ planes: z.array(esquemaPlan) }) } },
      },
      async (request) => {
        const planes = await enContexto(prisma, contextoDe(identidadDe(request)), async (tx) => {
          const filas = await tx.plan.findMany({
            orderBy: [{ activo: 'desc' }, { nombre: 'asc' }],
            select: { id: true },
          });
          return Promise.all(filas.map((f) => planConUso(tx, f.id)));
        });
        return { planes: planes.filter((p) => p !== null) };
      },
    );

    app.post(
      '/',
      {
        preHandler: requierePermiso('planes.gestionar'),
        schema: { body: esquemaPlanEntrada, response: { 201: z.object({ plan: esquemaPlan }) } },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        try {
          const plan = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            const datos = aGuardar(request.body, null);
            const creado = await tx.plan.create({ data: { ...datos, gimnasioId } });
            await registrarAuditoria(tx, {
              gimnasioId,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.PLAN_CREAR,
              entidad: 'plan',
              entidadId: creado.id,
              datos: { ...datos },
            });
            return planExistente(tx, creado.id);
          });
          return await reply.status(201).send({ plan });
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_NOMBRE_REPETIDO);
          throw error;
        }
      },
    );

    app.put(
      '/:id',
      {
        preHandler: requierePermiso('planes.gestionar'),
        schema: { params: esquemaParamId, body: esquemaPlanEntrada, response: respuestaPlan },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        try {
          const plan = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            const actual = await tx.plan.findUnique({ where: { id } });
            if (actual === null) throw noEncontrado('No encontramos ese plan.');
            // Un panel anterior no conoce los meses: se le avisa en vez de ignorar el cambio.
            const { duracionMeses, duracionDias } = request.body;
            const sinMeses = duracionMeses === undefined && actual.duracionMeses !== null;
            if (sinMeses && duracionDias !== actual.duracionDias) {
              throw conflicto(MENSAJE_PLAN_POR_MESES);
            }
            const datos = aGuardar(request.body, actual.duracionMeses);
            await tx.plan.update({ where: { id }, data: datos });
            if (actual.duracionMeses === null && datos.duracionMeses !== null) {
              await fijarDiaDePago(tx, id);
            }
            await registrarAuditoria(tx, {
              gimnasioId: identidad.gimnasioId,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.PLAN_EDITAR,
              entidad: 'plan',
              entidadId: id,
              datos: cambios(actual, datos),
            });
            return planExistente(tx, id);
          });
          return { plan };
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_NOMBRE_REPETIDO);
          throw error;
        }
      },
    );

    listo();
  };
}
