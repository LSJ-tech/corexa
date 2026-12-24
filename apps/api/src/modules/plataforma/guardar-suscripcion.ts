import {
  ACCIONES_AUDITORIA,
  fechaADate,
  fechaOpcional,
  hoyEnChile,
  type DatosSuscripcion,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, noEncontrado } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { cancelarSiPierdeElCobroAutomatico } from '../cobro-automatico/cancelacion.js';
import {
  bloquear,
  diaCobroDeLaPlataforma,
  gimnasioNoEncontrado,
  leerSuscripcion,
} from './comun.js';

type Actual = Awaited<ReturnType<typeof leerSuscripcion>>;

const invalido = (campo: string, mensaje: string) => errorDeValidacion([{ campo, mensaje }]);

/** El plan elegido y el precio que queda: el del plan, o uno propio con su motivo. */
async function elegirPlanYPrecio(tx: ClienteTx, datos: DatosSuscripcion, actual: Actual) {
  const plan = await tx.planComercial.findUnique({ where: { id: datos.planId } });
  if (plan === null) throw noEncontrado('No encontramos ese plan.');
  if (!plan.activo && actual?.planId !== plan.id) {
    throw invalido('planId', 'Ese plan está desactivado.');
  }
  const precio = datos.precioMensual ?? plan.precioMensual;
  const conDescuento = precio !== plan.precioMensual;
  if (conDescuento && datos.motivoPrecio === null) {
    throw invalido(
      'motivoPrecio',
      'Indica por qué este gimnasio paga un precio distinto al del plan.',
    );
  }
  return { plan, precio, conDescuento };
}

/** Nulo quita el inicio; sin el campo (`undefined`) no se toca. */
function fechaDeInicio(inicio: DatosSuscripcion['inicio']): Date | null | undefined {
  if (inicio === undefined || inicio === null) return inicio;
  return fechaADate(inicio);
}

async function validarReferido(tx: ClienteTx, gimnasioId: string, referidoPorId: string | null) {
  if (referidoPorId === null) return;
  if (referidoPorId === gimnasioId) {
    throw invalido('referidoPorId', 'Un gimnasio no puede recomendarse a sí mismo.');
  }
  if ((await tx.gimnasio.findUnique({ where: { id: referidoPorId } })) === null) {
    throw invalido('referidoPorId', 'No encontramos ese gimnasio.');
  }
}

/**
 * Asigna o cambia el plan de un gimnasio, su precio, su prueba y quién lo recomendó, en la
 * transacción en curso (con ese gimnasio como contexto). Deja la auditoría con el antes y el después.
 */
export async function guardarSuscripcion(
  tx: ClienteTx,
  opciones: { gimnasioId: string; usuarioId: string; datos: DatosSuscripcion },
) {
  const { gimnasioId, usuarioId, datos } = opciones;
  if ((await tx.gimnasio.findUnique({ where: { id: gimnasioId } })) === null) {
    throw gimnasioNoEncontrado();
  }
  await bloquear(tx, gimnasioId);
  const actual = await leerSuscripcion(tx, gimnasioId);
  const { plan, precio, conDescuento } = await elegirPlanYPrecio(tx, datos, actual);
  await validarReferido(tx, gimnasioId, datos.referidoPorId);
  if (actual !== null && actual.canceladaEn !== null) {
    throw conflicto('La suscripción está cancelada. Reactívala antes de cambiarla.');
  }
  const campos = {
    planId: plan.id,
    precioMensual: precio,
    motivoPrecio: conDescuento ? datos.motivoPrecio : null,
    pruebaHasta: datos.pruebaHasta === null ? null : fechaADate(datos.pruebaHasta),
    referidoPorId: datos.referidoPorId,
    notas: datos.notas,
  };
  const inicio = fechaDeInicio(datos.inicio);
  if (actual === null) {
    // Sin inicio ni día de cobro: hoy y el día de cobro de la plataforma.
    await tx.suscripcion.create({
      data: {
        gimnasioId,
        ...campos,
        inicio: inicio === undefined ? fechaADate(hoyEnChile()) : inicio,
        diaCobro: datos.diaCobro ?? (await diaCobroDeLaPlataforma(tx)),
      },
    });
  } else {
    // Al editar, lo que no viene no cambia.
    await tx.suscripcion.update({
      where: { gimnasioId },
      data: {
        ...campos,
        ...(inicio === undefined ? {} : { inicio }),
        ...(datos.diaCobro === undefined ? {} : { diaCobro: datos.diaCobro }),
      },
    });
  }
  // Un plan sin `cobro_automatico` deja de cobrarle a los socios.
  await cancelarSiPierdeElCobroAutomatico(tx);
  const despues = await leerSuscripcion(tx, gimnasioId);
  await registrarAuditoria(tx, {
    gimnasioId,
    usuarioId,
    accion: ACCIONES_AUDITORIA.SUSCRIPCION_EDITAR,
    entidad: 'suscripcion',
    entidadId: gimnasioId,
    datos: {
      plan: { antes: actual?.plan.nombre ?? null, despues: plan.nombre },
      precioMensual: { antes: actual?.precioMensual ?? null, despues: precio },
      pruebaHasta: {
        antes: fechaOpcional(actual?.pruebaHasta ?? null),
        despues: datos.pruebaHasta,
      },
      referidoPorId: { antes: actual?.referidoPorId ?? null, despues: datos.referidoPorId },
      inicio: {
        antes: fechaOpcional(actual?.inicio ?? null),
        despues: fechaOpcional(despues?.inicio ?? null),
      },
      diaCobro: { antes: actual?.diaCobro ?? null, despues: despues?.diaCobro ?? null },
    },
  });
  return despues;
}
