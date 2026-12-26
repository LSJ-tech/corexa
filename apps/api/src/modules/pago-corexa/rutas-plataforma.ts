import {
  ACCIONES_AUDITORIA,
  esquemaEncenderCobro,
  esquemaEstadoCuentaCorexa,
  esquemaListaPagosCorexaPorRevisar,
  esquemaParamId,
  esquemaResolverPagoCorexa,
  esquemaUrlConexion,
  esquemaVueltaConexion,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { conflicto, noEncontrado } from '../../lib/errores.js';
import { leerState } from '../../lib/state-conexion.js';
import { identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { errorDeConexion, servicioNoDisponible, stateNoValido } from '../cobro-en-linea/cuenta.js';
import type { ProveedorPagos } from '../cobro-en-linea/proveedor.js';
import { contextoSuperadmin } from '../gimnasios/rutas.js';
import {
  cambiarEncendidoCorexa,
  consumirStateCorexa,
  desconectarCuentaCorexa,
  guardarConexionCorexa,
  iniciarConexionCorexa,
  leerEstadoDeCuentaCorexa,
} from './cuenta.js';

/** Los pagos por revisar de todos los gimnasios, del más antiguo al más nuevo. */
async function listarPorRevisar(tx: ClienteTx) {
  const filas = await tx.cobroCorexa.findMany({
    where: { estado: 'por_revisar' },
    orderBy: [{ creadoEn: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      gimnasio: { select: { id: true, nombre: true } },
      monto: true,
      motivo: true,
      proveedorPagoId: true,
      creadoEn: true,
    },
  });
  return filas.map(({ proveedorPagoId, creadoEn, ...fila }) => ({
    ...fila,
    numeroOperacion: proveedorPagoId,
    creadoEn: creadoEn.toISOString(),
  }));
}

/**
 * `por_revisar` → `resuelto`, con la nota de quien lo resolvió. No mueve plata ni la vigencia. El
 * motivo se conserva: así un aviso repetido no lo vuelve a abrir. Si se reabrió, la nota nueva
 * reemplaza a la anterior, que queda en la auditoría.
 *
 * Solo resuelve lo que se vio: si el motivo ya no es el de la lista (llegó un segundo pago), 409;
 * resuelto, nada volvería a mostrarlo.
 */
async function resolverPago(
  tx: ClienteTx,
  p: {
    gimnasioId: string;
    usuarioId: string;
    cobroId: string;
    nota: string;
    motivo: string | null;
  },
): Promise<void> {
  // Se turna con una confirmación en curso, que bloquea la misma fila.
  await tx.$queryRaw`SELECT 1 FROM cobros_corexa WHERE id = ${p.cobroId}::uuid FOR UPDATE`;
  const cobro = await tx.cobroCorexa.findUniqueOrThrow({
    where: { id: p.cobroId, gimnasioId: p.gimnasioId },
    select: { estado: true, motivo: true, monto: true },
  });
  if (cobro.estado !== 'por_revisar') throw conflicto('Este pago no está por revisar.');
  if (cobro.motivo !== p.motivo) {
    throw conflicto('Este pago cambió mientras lo mirabas. Revisa la lista de nuevo.');
  }
  await tx.cobroCorexa.update({
    where: { id: p.cobroId },
    data: { estado: 'resuelto', nota: p.nota, resueltoPorId: p.usuarioId, resueltoEn: new Date() },
  });
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.PAGO_COREXA_RESOLVER,
    entidad: 'cobro_corexa',
    entidadId: p.cobroId,
    datos: { nota: p.nota, motivo: cobro.motivo, monto: cobro.monto },
  });
}

/**
 * Conectar la cuenta de Mercado Pago de la plataforma, encender o apagar los pagos de COREXA,
 * desconectarla y resolver los pagos por revisar. Solo el superadmin. Ninguna respuesta lleva
 * tokens ni el vendedor.
 */
export function rutasPagoCorexaPlataforma(
  prisma: ClienteBD,
  proveedor: ProveedorPagos | null,
  config: Config,
) {
  const soloSuperadmin = requierePermiso('plataforma.gestionar');
  // La dirección de vuelta ya registrada en Mercado Pago: la misma de los gimnasios.
  const urlRetorno = `${config.APP_URL}/configuracion/cobro-en-linea/conectado`;
  const clave = config.MP_CLAVE_CIFRADO;
  const disponible = proveedor !== null && clave !== undefined;

  /** Lo que hace falta para hablar con Mercado Pago: el proveedor y la clave de cifrado. */
  function servicio(): { proveedor: ProveedorPagos; clave: string } {
    if (proveedor === null || clave === undefined) throw servicioNoDisponible();
    return { proveedor, clave };
  }

  function comoSuperadmin<T>(
    request: FastifyRequest,
    operacion: (tx: ClienteTx, usuarioId: string) => Promise<T>,
  ): Promise<T> {
    const identidad = identidadDe(request);
    return enContexto(prisma, contextoSuperadmin(identidad, null), (tx) =>
      operacion(tx, identidad.usuarioId),
    );
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.get(
      '/cuenta',
      { preHandler: soloSuperadmin, schema: { response: { 200: esquemaEstadoCuentaCorexa } } },
      (request) =>
        comoSuperadmin(request, (tx) => leerEstadoDeCuentaCorexa(tx, disponible, new Date())),
    );

    app.post(
      '/conexion',
      { preHandler: soloSuperadmin, schema: { response: { 200: esquemaUrlConexion } } },
      async (request) => {
        const url = await comoSuperadmin(request, (tx, usuarioId) =>
          iniciarConexionCorexa(
            tx,
            usuarioId,
            servicio().proveedor,
            config.JWT_ACCESS_SECRET,
            urlRetorno,
            new Date(),
          ),
        );
        return { url };
      },
    );

    app.post(
      '/conexion/vuelta',
      {
        preHandler: soloSuperadmin,
        schema: { body: esquemaVueltaConexion, response: { 200: esquemaEstadoCuentaCorexa } },
      },
      async (request) => {
        const { code, state } = request.body;

        // Primero se gasta el state (un solo uso, y solo de quien lo pidió); recién después se
        // le pregunta a Mercado Pago, fuera de la transacción.
        const mercadoPago = await comoSuperadmin(request, async (tx, usuarioId) => {
          const mercadoPago = servicio();
          const datos = leerState(state, config.JWT_ACCESS_SECRET, new Date());
          if (
            datos?.ambito !== 'corexa' ||
            datos.usuarioId !== usuarioId ||
            !(await consumirStateCorexa(tx, datos, new Date()))
          ) {
            throw stateNoValido();
          }
          return mercadoPago;
        });

        const tokens = await mercadoPago.proveedor
          .canjearCodigo(code, urlRetorno)
          .catch((error: unknown) => {
            throw errorDeConexion(error);
          });

        return comoSuperadmin(request, async (tx, usuarioId) => {
          await guardarConexionCorexa(tx, usuarioId, tokens, mercadoPago.clave, new Date());
          return leerEstadoDeCuentaCorexa(tx, disponible, new Date());
        });
      },
    );

    app.put(
      '/encendido',
      {
        preHandler: soloSuperadmin,
        schema: { body: esquemaEncenderCobro, response: { 200: esquemaEstadoCuentaCorexa } },
      },
      (request) =>
        comoSuperadmin(request, async (tx, usuarioId) => {
          await cambiarEncendidoCorexa(tx, usuarioId, request.body.encendido);
          return leerEstadoDeCuentaCorexa(tx, disponible, new Date());
        }),
    );

    app.get(
      '/por-revisar',
      {
        preHandler: soloSuperadmin,
        schema: { response: { 200: esquemaListaPagosCorexaPorRevisar } },
      },
      (request) => comoSuperadmin(request, async (tx) => ({ cobros: await listarPorRevisar(tx) })),
    );

    app.post(
      '/cobros/:id/resolver',
      {
        preHandler: soloSuperadmin,
        schema: { params: esquemaParamId, body: esquemaResolverPagoCorexa },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const cobroId = request.params.id.toLowerCase();
        const cobro = await comoSuperadmin(request, (tx) =>
          tx.cobroCorexa.findUnique({ where: { id: cobroId }, select: { gimnasioId: true } }),
        );
        if (cobro === null) throw noEncontrado('No encontramos ese pago.');
        // La base solo deja cambiar un cobro con el contexto de su gimnasio.
        const { gimnasioId } = cobro;
        await enContexto(prisma, contextoSuperadmin(identidad, gimnasioId), (tx) =>
          resolverPago(tx, {
            gimnasioId,
            usuarioId: identidad.usuarioId,
            cobroId,
            nota: request.body.nota,
            motivo: request.body.motivo,
          }),
        );
        return reply.status(204).send();
      },
    );

    app.delete('/conexion', { preHandler: soloSuperadmin }, async (request, reply) => {
      await comoSuperadmin(request, (tx, usuarioId) =>
        desconectarCuentaCorexa(tx, usuarioId, new Date()),
      );
      return reply.status(204).send();
    });

    listo();
  };
}
