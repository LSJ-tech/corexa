import {
  ACCIONES_AUDITORIA,
  cobroDeSuscripcion,
  dateAFecha,
  esquemaAvisoDelGimnasio,
  esquemaEnviarAvisoPago,
  esquemaMiSuscripcion,
  fechaADate,
  fechaOpcional,
  hoyEnChile,
  type AvisoDelGimnasio,
  type EstadoSuscripcion,
  type FechaISO,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, esViolacionDeUnicidad, type ClienteBD } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { diaCobroDeLaPlataforma } from '../plataforma/comun.js';
import { aSuscripcion, INCLUIR_SUSCRIPCION, type FilaSuscripcion } from '../plataforma/mapeo.js';

/**
 * "Mi suscripción": lo que el administrador de un gimnasio ve de su plan en COREXA y el aviso
 * "ya transferí". Solo lee lo de su gimnasio (RLS lo exige además de la consulta). No ve notas
 * internas, el motivo de su precio, quién lo recomendó ni el motivo de una suspensión.
 * El aviso no cambia nada: el superadmin lo confirma al ver la plata en su banco.
 */

const CLAVE_DATOS_TRANSFERENCIA = 'datos_transferencia';
const ORDEN_RECIENTE = [{ creadoEn: 'desc' }, { id: 'desc' }] as const;

function aAviso(fila: {
  id: string;
  fechaPago: Date;
  monto: number;
  meses: number;
  referencia: string | null;
  estado: string;
  motivoRechazo: string | null;
  creadoEn: Date;
}): AvisoDelGimnasio {
  return {
    id: fila.id,
    fechaPago: dateAFecha(fila.fechaPago),
    monto: fila.monto,
    meses: fila.meses,
    referencia: fila.referencia,
    estado: fila.estado as AvisoDelGimnasio['estado'],
    motivoRechazo: fila.motivoRechazo,
    creadoEn: fila.creadoEn.toISOString(),
  };
}

/** Lo que cuesta pagar 1 mes hoy y hasta cuándo cubre; nulo si la suscripción está cerrada. */
function proximoPago(
  fila: Pick<
    FilaSuscripcion,
    'vigenteHasta' | 'pruebaHasta' | 'inicio' | 'diaCobro' | 'precioMensual'
  >,
  estado: EstadoSuscripcion,
  hoy: FechaISO,
  diaCobroPlataforma: number,
): { monto: number; cubreHasta: string } | null {
  if (estado === 'cancelada' || estado === 'suspendida') return null;
  const cobro = cobroDeSuscripcion({
    vigenteHasta: fechaOpcional(fila.vigenteHasta),
    pruebaHasta: fechaOpcional(fila.pruebaHasta),
    inicio: fechaOpcional(fila.inicio),
    diaCobro: fila.diaCobro ?? diaCobroPlataforma,
    fechaPago: hoy,
    meses: 1,
    precio: fila.precioMensual,
  });
  return { monto: cobro.monto, cubreHasta: cobro.vigenteHasta };
}

export function rutasSuscripcion(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const soloAdmin = requierePermiso('suscripcion.ver');

    app.get(
      '/',
      { preHandler: soloAdmin, schema: { response: { 200: esquemaMiSuscripcion } } },
      async (request) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        const hoy = hoyEnChile();
        const datos = await enContexto(prisma, contextoDe(identidad), async (tx) => ({
          suscripcion: await tx.suscripcion.findUnique({
            where: { gimnasioId },
            include: INCLUIR_SUSCRIPCION,
          }),
          pagos: await tx.pagoSuscripcion.findMany({
            where: { gimnasioId, anulado: false },
            orderBy: [...ORDEN_RECIENTE],
            take: 24,
          }),
          avisos: await tx.avisoPagoSuscripcion.findMany({
            where: { gimnasioId },
            orderBy: [...ORDEN_RECIENTE],
            take: 5,
          }),
          ajuste: await tx.ajustePlataforma.findUnique({
            where: { clave: CLAVE_DATOS_TRANSFERENCIA },
          }),
          diaCobroPlataforma: await diaCobroDeLaPlataforma(tx),
        }));
        const suscripcion =
          datos.suscripcion === null ? null : aSuscripcion(datos.suscripcion, hoy);
        return {
          hoy,
          suscripcion:
            suscripcion === null || datos.suscripcion === null
              ? null
              : {
                  plan: {
                    nombre: suscripcion.plan.nombre,
                    precioMensual: suscripcion.plan.precioMensual,
                    topeSocios: suscripcion.plan.topeSocios,
                  },
                  precioMensual: suscripcion.precioMensual,
                  pruebaHasta: suscripcion.pruebaHasta,
                  vigenteHasta: suscripcion.vigenteHasta,
                  estado: suscripcion.estado,
                  diasDeAtraso: suscripcion.diasDeAtraso,
                  proximoPago: proximoPago(
                    datos.suscripcion,
                    suscripcion.estado,
                    hoy,
                    datos.diaCobroPlataforma,
                  ),
                },
          pagos: datos.pagos.map((pago) => ({
            id: pago.id,
            monto: pago.monto,
            meses: pago.meses,
            fechaPago: dateAFecha(pago.fechaPago),
            vigenteHasta: dateAFecha(pago.vigenteHasta),
          })),
          avisos: datos.avisos.map(aAviso),
          datosTransferencia: datos.ajuste?.valor ?? null,
        };
      },
    );

    app.post(
      '/avisos',
      {
        preHandler: soloAdmin,
        schema: {
          body: esquemaEnviarAvisoPago,
          response: { 201: z.object({ aviso: esquemaAvisoDelGimnasio }) },
        },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        const datos = request.body;
        if (datos.fechaPago > hoyEnChile()) {
          throw errorDeValidacion([
            { campo: 'fechaPago', mensaje: 'La fecha de la transferencia no puede ser futura.' },
          ]);
        }
        try {
          const aviso = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            if ((await tx.suscripcion.findUnique({ where: { gimnasioId } })) === null) {
              throw conflicto('Tu gimnasio todavía no tiene una suscripción activa en COREXA.');
            }
            const pendiente = await tx.avisoPagoSuscripcion.findFirst({
              where: { gimnasioId, estado: 'pendiente' },
            });
            if (pendiente !== null) throw conflictoPendiente();
            const creado = await tx.avisoPagoSuscripcion.create({
              data: {
                gimnasioId,
                fechaPago: fechaADate(datos.fechaPago),
                monto: datos.monto,
                meses: datos.meses,
                referencia: datos.referencia,
                reportadoPorId: identidad.usuarioId,
              },
            });
            await registrarAuditoria(tx, {
              gimnasioId,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.AVISO_PAGO_ENVIAR,
              entidad: 'aviso_pago_suscripcion',
              entidadId: creado.id,
              datos: { monto: datos.monto, meses: datos.meses, fechaPago: datos.fechaPago },
            });
            return creado;
          });
          return await reply.status(201).send({ aviso: aAviso(aviso) });
        } catch (error) {
          // Dos avisos a la vez: el índice único deja pasar solo uno.
          if (esViolacionDeUnicidad(error)) throw conflictoPendiente();
          throw error;
        }
      },
    );

    listo();
  };
}

function conflictoPendiente() {
  return conflicto('Ya tienes un aviso de transferencia esperando confirmación.');
}
