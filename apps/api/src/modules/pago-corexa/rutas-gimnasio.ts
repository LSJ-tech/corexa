import {
  CODIGOS_ERROR,
  esquemaRevisarPago,
  esquemaRevisionPagoCorexa,
  esquemaUrlPago,
  type RevisionPagoCorexa,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { ErrorApp, noEncontrado, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { ID_DE_PAGO } from '../cobro-en-linea/confirmar.js';
import { rechazarSoporte, servicioNoDisponible } from '../cobro-en-linea/cuenta.js';
import { ErrorProveedorPagos, type ProveedorPagos } from '../cobro-en-linea/proveedor.js';
import { crearCobroCorexa, referenciaCorexa } from './cobros.js';
import { confirmarCobroCorexa } from './confirmar.js';
import { contextoDeCorexa } from './contexto.js';
import { tokenCorexa } from './cuenta.js';

/**
 * Pagar la mensualidad de COREXA desde Mi suscripción. Solo el administrador; el acceso de
 * soporte no puede. El rol y el soporte se revisan con la identidad de quien pide, y después se
 * trabaja con el contexto corexa de su gimnasio: el gimnasio nunca sale del pedido.
 */

/** Tope por IP de cada ruta: las dos pueden llamar a Mercado Pago. */
const LIMITE_PAGOS = { max: 30, timeWindow: '15 minutes' } as const;

const parametrosDeCobro = z.object({ cobroId: z.string().max(64) });

const cobroNoEncontrado = () => noEncontrado('No encontramos ese pago.');

function errorDePago(error: unknown): unknown {
  if (!(error instanceof ErrorProveedorPagos)) return error;
  return new ErrorApp(
    error.transitorio ? 503 : 502,
    CODIGOS_ERROR.ERROR_INTERNO,
    error.transitorio
      ? 'No pudimos conectar con Mercado Pago. Intenta de nuevo en unos minutos.'
      : 'No pudimos preparar tu pago. Intenta más tarde o paga por transferencia.',
  );
}

/** Lo que se le dice al gimnasio: sin motivos internos. Un cobro vencido puede estar en camino. */
function estadoDelPago(estado: string): RevisionPagoCorexa['estado'] {
  if (estado === 'aplicado') return 'pagado';
  if (estado === 'rechazado') return 'rechazado';
  return estado === 'creado' || estado === 'vencido' ? 'confirmando' : 'en_revision';
}

export function rutasPagoCorexaGimnasio(
  prisma: ClienteBD,
  proveedor: ProveedorPagos | null,
  config: Config,
) {
  // El factor es 1 salvo en los E2E (ver config/env.ts).
  const limite = { ...LIMITE_PAGOS, max: LIMITE_PAGOS.max * config.FACTOR_LIMITES_AUTH };
  const soloAdmin = requierePermiso('suscripcion.ver');

  /** El gimnasio de un administrador que no entra por soporte. */
  async function gimnasioQuePaga(request: FastifyRequest) {
    const identidad = identidadDe(request);
    const { gimnasioId, usuarioId } = identidad;
    if (gimnasioId === null) throw prohibido();
    await enContexto(prisma, contextoDe(identidad), (tx) => rechazarSoporte(tx, usuarioId));
    return { gimnasioId, usuarioId };
  }

  /** El proveedor de pagos, si el servidor puede cobrar en línea. */
  function proveedorDisponible(): ProveedorPagos {
    if (proveedor === null || config.MP_CLAVE_CIFRADO === undefined) throw servicioNoDisponible();
    return proveedor;
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.post(
      '/',
      {
        preHandler: soloAdmin,
        config: { rateLimit: limite },
        schema: { response: { 200: esquemaUrlPago } },
      },
      async (request) => {
        const { gimnasioId, usuarioId } = await gimnasioQuePaga(request);
        const pagos = proveedorDisponible();
        const contexto = contextoDeCorexa(gimnasioId);
        const ahora = new Date();

        // 1. El cobro, con la suscripción bloqueada: se confirma antes de hablar con Mercado Pago.
        const { cobro, codigoAviso, plan } = await enContexto(prisma, contexto, async (tx) => {
          const creado = await crearCobroCorexa(tx, { gimnasioId, usuarioId, ahora });
          const cuenta = await tx.cuentaCorexa.findFirstOrThrow({ select: { codigoAviso: true } });
          const suscripcion = await tx.suscripcion.findUniqueOrThrow({
            where: { gimnasioId },
            select: { plan: { select: { nombre: true } } },
          });
          return {
            cobro: creado,
            codigoAviso: cuenta.codigoAviso,
            plan: suscripcion.plan.nombre,
          };
        });
        if (cobro.urlPago !== null) return { urlPago: cobro.urlPago };

        // 2. La preferencia, fuera de toda transacción: Mercado Pago puede tardar.
        let preferencia;
        try {
          const credencial = await tokenCorexa({ prisma, proveedor: pagos, config, ahora });
          if (credencial === null) throw servicioNoDisponible();
          preferencia = await pagos.crearPreferencia(credencial.token, {
            referencia: referenciaCorexa(cobro.id),
            titulo: `COREXA Gym · ${plan}`,
            monto: cobro.monto,
            expiraEn: cobro.expiraEn,
            urlAviso: `${config.API_URL}/v1/pago-corexa/avisos/${codigoAviso}`,
            urlVuelta: `${config.APP_URL}/suscripcion?cobro=${cobro.id}`,
          });
        } catch (error) {
          throw errorDePago(error);
        }

        // 3. Se anota en el cobro. Si otra solicitud ya lo hizo, vale la de esa.
        const urlPago = await enContexto(prisma, contexto, async (tx) => {
          const { count } = await tx.cobroCorexa.updateMany({
            where: { id: cobro.id, gimnasioId, urlPago: null },
            data: { preferenciaId: preferencia.preferenciaId, urlPago: preferencia.urlPago },
          });
          if (count === 1) return preferencia.urlPago;
          const guardado = await tx.cobroCorexa.findUnique({
            where: { id: cobro.id },
            select: { urlPago: true },
          });
          return guardado?.urlPago ?? preferencia.urlPago;
        });
        return { urlPago };
      },
    );

    // El administrador vuelve de Mercado Pago: se consulta su pago por si el aviso no ha llegado.
    app.post(
      '/:cobroId/revisar',
      {
        preHandler: soloAdmin,
        config: { rateLimit: limite },
        schema: {
          params: parametrosDeCobro,
          body: esquemaRevisarPago,
          response: { 200: esquemaRevisionPagoCorexa },
        },
      },
      async (request) => {
        const { gimnasioId } = await gimnasioQuePaga(request);
        // En minúsculas, como se guarda y como lo lleva la referencia de sus pagos.
        const cobroId = request.params.cobroId.toLowerCase();
        if (!z.uuid().safeParse(cobroId).success) throw cobroNoEncontrado();
        const leer = () =>
          enContexto(prisma, contextoDeCorexa(gimnasioId), (tx) =>
            tx.cobroCorexa.findUnique({
              where: { id: cobroId, gimnasioId },
              select: { estado: true },
            }),
          );
        const antes = await leer();
        if (antes === null) throw cobroNoEncontrado();

        // El número del pago es solo una pista, y si viene mal escrito se ignora.
        const { pagoProveedorId } = request.body;
        const pista =
          pagoProveedorId !== undefined && ID_DE_PAGO.test(pagoProveedorId)
            ? { pagoProveedorId }
            : {};
        // Uno ya aplicado solo se mira si vuelve con un número: pudo ser un segundo pago. Sin
        // revisar si los pagos siguen encendidos: la plata ya pudo llegar.
        let consultado = true;
        if (antes.estado !== 'aplicado' || pista.pagoProveedorId !== undefined) {
          try {
            const resultado = await confirmarCobroCorexa(
              { prisma, proveedor: proveedorDisponible(), config, ahora: new Date() },
              { gimnasioId, cobroId, ...pista },
            );
            consultado = resultado !== 'sin_consulta';
          } catch (error) {
            // Si Mercado Pago no responde, se sigue confirmando: el aviso o la tarea lo harán.
            if (!(error instanceof ErrorProveedorPagos)) throw error;
            consultado = false;
          }
        }
        const despues = await leer();
        return { estado: estadoDelPago(despues?.estado ?? antes.estado), consultado };
      },
    );

    listo();
  };
}
