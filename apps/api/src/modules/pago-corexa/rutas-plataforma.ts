import {
  esquemaEncenderCobro,
  esquemaEstadoCuentaCorexa,
  esquemaUrlConexion,
  esquemaVueltaConexion,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import {
  errorDeConexion,
  leerState,
  servicioNoDisponible,
  stateNoValido,
} from '../cobro-en-linea/cuenta.js';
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

/**
 * Conectar la cuenta de Mercado Pago de la plataforma, encender o apagar los pagos de COREXA y
 * desconectarla. Solo el superadmin. Ninguna respuesta lleva tokens ni el vendedor.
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

    app.delete('/conexion', { preHandler: soloSuperadmin }, async (request, reply) => {
      await comoSuperadmin(request, (tx, usuarioId) =>
        desconectarCuentaCorexa(tx, usuarioId, new Date()),
      );
      return reply.status(204).send();
    });

    listo();
  };
}
