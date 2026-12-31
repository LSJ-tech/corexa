import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  esquemaCambiarPlan,
  esquemaParamId,
  esquemaSocioDetalle,
  fechaADate,
  hoyEnChile,
  mismaDuracion,
  previsionDeCambio,
  type DatosCambiarPlan,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { alinearMembresia } from '../cobro-automatico/alinear.js';
import { tocadasEn } from '../cobro-automatico/cancelacion.js';
import { membresiaBloqueada } from './membresia-bloqueada.js';
import { detalleExistente } from './detalle.js';

const MENSAJE_OTRA_FECHA =
  'El nuevo vencimiento no es el que muestra tu pantalla. Recarga la página y revisa antes de guardar.';

/**
 * El precio especial que queda. Nunca se borra solo (decisión del dueño); si cambia la duración
 * hay que confirmarlo, porque el mismo monto pasaría a cubrir otro periodo.
 */
function precioEspecialQueQueda(p: {
  actual: number | null;
  confirmado: number | undefined;
  mismaDuracion: boolean;
}): number | null {
  const error = (mensaje: string) => errorDeValidacion([{ campo: 'precioEspecial', mensaje }]);
  if (p.actual === null) {
    if (p.confirmado === undefined) return null;
    throw error('Este socio no tiene precio especial. Recarga la página.');
  }
  if (p.confirmado !== undefined) return p.confirmado;
  if (p.mismaDuracion) return p.actual;
  throw error('Este socio tiene precio especial: confírmalo para la nueva duración.');
}

/** Cambia el plan o la fecha de inicio de la membresía vigente. Los pagos no se tocan. */
async function cambiarPlan(
  tx: ClienteTx,
  p: { socioId: string; gimnasioId: string; usuarioId: string; datos: DatosCambiarPlan },
): Promise<void> {
  const { planId, inicio, vencimientoEsperado } = p.datos;
  // Bloqueada: un pago a la vez no puede calcularse con el plan que se está reemplazando.
  const membresia = await membresiaBloqueada(tx, p.socioId);
  const cambiaDePlan = planId !== membresia.planId;
  const nuevo = await tx.plan.findUnique({ where: { id: planId } });
  // El plan que ya tiene puede estar desactivado: corregir el inicio sigue permitido.
  if (nuevo === null || (cambiaDePlan && !nuevo.activo)) {
    throw errorDeValidacion([{ campo: 'planId', mensaje: 'Elige un plan activo.' }]);
  }
  const actual = await tx.plan.findUniqueOrThrow({ where: { id: membresia.planId } });
  const congelada = membresia.estado === 'congelada';
  const antes = {
    planId: membresia.planId,
    inicio: dateAFecha(membresia.inicio),
    vencimiento: dateAFecha(membresia.vencimiento),
    diaPago: membresia.diaPago,
    precioEspecial: membresia.precioEspecial,
  };
  const prevision = previsionDeCambio({
    hoy: hoyEnChile(),
    congelada,
    tienePagos: (await tx.pago.count({ where: { membresiaId: membresia.id, anulado: false } })) > 0,
    actual: { ...antes, plan: actual },
    nuevo: { planId, plan: nuevo, inicio },
  });
  if (!prevision.ok) {
    // Congelada o vencida: el dato es válido, pero hoy no se puede.
    if (prevision.campo === 'planId' && (congelada || cambiaDePlan)) {
      throw conflicto(prevision.mensaje);
    }
    throw errorDeValidacion([{ campo: prevision.campo, mensaje: prevision.mensaje }]);
  }
  if (prevision.vencimiento !== vencimientoEsperado) throw conflicto(MENSAJE_OTRA_FECHA);

  const despues = {
    planId,
    inicio,
    vencimiento: prevision.vencimiento,
    diaPago: prevision.diaPago,
    precioEspecial: precioEspecialQueQueda({
      actual: membresia.precioEspecial,
      confirmado: p.datos.precioEspecial,
      mismaDuracion: mismaDuracion(actual, nuevo),
    }),
  };
  await tx.membresia.update({
    where: { id: membresia.id },
    data: {
      planId,
      inicio: fechaADate(inicio),
      vencimiento: fechaADate(prevision.vencimiento),
      diaPago: prevision.diaPago,
      precioEspecial: despues.precioEspecial,
    },
  });
  // Otro plan: la suscripción era del anterior. El mismo plan con otro inicio o día de pago: el
  // vencimiento cambió y Mercado Pago no mueve su fecha. Solo cambia el precio especial: el monto.
  const cambiaElCobro =
    cambiaDePlan ||
    prevision.vencimiento !== antes.vencimiento ||
    prevision.diaPago !== antes.diaPago;
  if (cambiaDePlan) await alinearMembresia(tx, membresia.id, 'cancelar', new Date(), 'cambio_plan');
  else if (cambiaElCobro) await alinearMembresia(tx, membresia.id, 'vencimiento', new Date());
  else await alinearMembresia(tx, membresia.id, 'precio', new Date());
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.MEMBRESIA_EDITAR,
    entidad: 'membresia',
    entidadId: membresia.id,
    datos: { socioId: p.socioId, antes, despues },
  });
}

export function rutasCambiarPlan(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.put(
      '/:id/membresia',
      {
        preHandler: requierePermiso('membresias.cambiar'),
        schema: {
          params: esquemaParamId,
          body: esquemaCambiarPlan,
          response: { 200: z.object({ socio: esquemaSocioDetalle }) },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const socioId = request.params.id;
        let tocadas: string[] = [];
        const respuesta = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          await cambiarPlan(tx, { socioId, gimnasioId, usuarioId, datos: request.body });
          tocadas = tocadasEn(tx);
          return { socio: await detalleExistente(tx, socioId) };
        });
        app.sincronizarSuscripciones(gimnasioId, tocadas);
        return respuesta;
      },
    );

    listo();
  };
}
