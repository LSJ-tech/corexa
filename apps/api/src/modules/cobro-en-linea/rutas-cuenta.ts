import {
  esquemaEncenderCobro,
  esquemaEstadoCobroAutomatico,
  esquemaEstadoCobroEnLinea,
  esquemaUrlConexion,
  esquemaVueltaConexion,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { conflicto, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import { sincronizarCancelacionesPendientes } from '../cobro-automatico/alinear.js';
import { tocadasEn } from '../cobro-automatico/cancelacion.js';
import { exigirFuncion, funcionesDelGimnasio } from '../plataforma/funciones.js';
import {
  cambiarAutomaticoEncendido,
  cambiarEncendido,
  consumirState,
  desconectarCuenta,
  errorDeConexion,
  guardarConexion,
  iniciarConexion,
  leerEstadoDeCuenta,
  leerState,
  rechazarSoporte,
  servicioNoDisponible,
  stateNoValido,
  tokenVigente,
} from './cuenta.js';
import type { ProveedorPagos } from './proveedor.js';

/** Quién pide, con el soporte rechazado y, si se pide, el plan con la función. */
async function revisar(tx: ClienteTx, request: FastifyRequest, exigirPlan: boolean) {
  const identidad = identidadDe(request);
  const gimnasioId = identidad.gimnasioId;
  if (gimnasioId === null) throw prohibido();
  await rechazarSoporte(tx, identidad.usuarioId);
  if (exigirPlan) await exigirFuncion(tx, 'cobro_en_linea');
  return { gimnasioId, usuarioId: identidad.usuarioId };
}

/**
 * Conectar la cuenta de Mercado Pago del gimnasio, encender o apagar el cobro en línea y
 * desconectarla. Solo el administrador (no el soporte de COREXA), y salvo el estado, solo con la
 * función `cobro_en_linea` en el plan. Ninguna respuesta lleva tokens.
 */
export function rutasCuentaCobro(
  prisma: ClienteBD,
  proveedor: ProveedorPagos | null,
  config: Config,
) {
  const configurar = requierePermiso('cobro_en_linea.configurar');
  const urlRetorno = `${config.APP_URL}/configuracion/cobro-en-linea/conectado`;
  const clave = config.MP_CLAVE_CIFRADO;

  /** Lo que hace falta para hablar con Mercado Pago: el proveedor y la clave de cifrado. */
  function servicio(): { proveedor: ProveedorPagos; clave: string } {
    if (proveedor === null || clave === undefined) throw servicioNoDisponible();
    return { proveedor, clave };
  }

  /**
   * ¿Se puede hablar hoy con Mercado Pago en nombre del gimnasio? Con la renovación rechazada o sin
   * token, no: ahí ya no hay cómo cancelar nada y se deja desconectar. Una falla pasajera del
   * proveedor no prueba que la cuenta esté perdida, así que cuenta como utilizable.
   */
  async function cuentaUtilizable(
    request: FastifyRequest,
    mercadoPago: ProveedorPagos,
    claveCifrado: string,
  ): Promise<boolean> {
    try {
      const credencial = await tokenVigente(
        prisma,
        contextoDe(identidadDe(request)),
        mercadoPago,
        claveCifrado,
        { incluirApagada: true },
      );
      return credencial !== null;
    } catch {
      return true;
    }
  }

  async function comoAdmin<T>(
    request: FastifyRequest,
    exigirPlan: boolean,
    operacion: (tx: ClienteTx, quien: { gimnasioId: string; usuarioId: string }) => Promise<T>,
  ): Promise<T> {
    return enContexto(prisma, contextoDe(identidadDe(request)), async (tx) =>
      operacion(tx, await revisar(tx, request, exigirPlan)),
    );
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.get(
      '/estado',
      { preHandler: configurar, schema: { response: { 200: esquemaEstadoCobroEnLinea } } },
      (request) =>
        comoAdmin(request, false, async (tx, { gimnasioId }) => {
          const incluida = (await funcionesDelGimnasio(tx)).includes('cobro_en_linea');
          const disponible = incluida && proveedor !== null && clave !== undefined;
          return leerEstadoDeCuenta(tx, gimnasioId, { incluida, disponible });
        }),
    );

    app.post(
      '/conexion',
      { preHandler: configurar, schema: { response: { 200: esquemaUrlConexion } } },
      async (request) => {
        const url = await comoAdmin(request, true, (tx, quien) =>
          iniciarConexion(
            tx,
            quien,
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
        preHandler: configurar,
        schema: { body: esquemaVueltaConexion, response: { 200: esquemaEstadoCobroEnLinea } },
      },
      async (request) => {
        const { code, state } = request.body;

        // Primero se gasta el state (un solo uso, y solo de quien lo pidió); recién después se
        // le pregunta a Mercado Pago, fuera de la transacción.
        const { quien, mercadoPago } = await comoAdmin(request, true, async (tx, quien) => {
          const mercadoPago = servicio();
          const datos = leerState(state, config.JWT_ACCESS_SECRET, new Date());
          if (
            datos?.gimnasioId !== quien.gimnasioId ||
            datos.usuarioId !== quien.usuarioId ||
            !(await consumirState(tx, datos, new Date()))
          ) {
            throw stateNoValido();
          }
          return { quien, mercadoPago };
        });

        const tokens = await mercadoPago.proveedor
          .canjearCodigo(code, urlRetorno)
          .catch((error: unknown) => {
            throw errorDeConexion(error);
          });

        return comoAdmin(request, true, async (tx) => {
          await guardarConexion(tx, quien, tokens, mercadoPago.clave, new Date());
          return leerEstadoDeCuenta(tx, quien.gimnasioId);
        });
      },
    );

    app.put(
      '/encendido',
      {
        preHandler: configurar,
        schema: { body: esquemaEncenderCobro, response: { 200: esquemaEstadoCobroEnLinea } },
      },
      async (request) => {
        let tocadas: string[] = [];
        const estado = await comoAdmin(request, true, async (tx, quien) => {
          await cambiarEncendido(tx, quien, request.body.encendido);
          tocadas = tocadasEn(tx);
          return {
            gimnasioId: quien.gimnasioId,
            estado: await leerEstadoDeCuenta(tx, quien.gimnasioId),
          };
        });
        // Apagar cancela las inscripciones sin terminar: se le avisa a Mercado Pago ya confirmado.
        app.sincronizarSuscripciones(estado.gimnasioId, tocadas);
        return estado.estado;
      },
    );

    // El interruptor del cobro automático. El plan se revisa adentro: sin él, encender es un 409.
    app.put(
      '/automatico',
      {
        preHandler: configurar,
        schema: { body: esquemaEncenderCobro, response: { 200: esquemaEstadoCobroAutomatico } },
      },
      async (request) => {
        let tocadas: string[] = [];
        const estado = await comoAdmin(request, false, async (tx, quien) => {
          await cambiarAutomaticoEncendido(tx, quien, request.body.encendido);
          tocadas = tocadasEn(tx);
          const cuenta = await tx.cuentaCobro.findUnique({
            where: { gimnasioId: quien.gimnasioId },
            select: { automaticoEncendido: true },
          });
          return {
            gimnasioId: quien.gimnasioId,
            incluida: (await funcionesDelGimnasio(tx)).includes('cobro_automatico'),
            encendido: cuenta?.automaticoEncendido === true,
          };
        });
        // Apagar canceló las suscripciones: se llevan a Mercado Pago ya confirmado el cambio.
        app.sincronizarSuscripciones(estado.gimnasioId, tocadas);
        return { incluida: estado.incluida, encendido: estado.encendido };
      },
    );

    app.delete('/conexion', { preHandler: configurar }, async (request, reply) => {
      const { gimnasioId } = await comoAdmin(request, true, (_tx, quien) => Promise.resolve(quien));
      // Al soltar la cuenta se borran los tokens y no hay cómo cancelar nada después: primero se
      // le avisa a Mercado Pago, sin tope y fuera de toda transacción, de lo que ya está cancelado
      // en Corexa. Si algo no llega y la cuenta todavía sirve, se espera.
      if (proveedor !== null && clave !== undefined) {
        const sinAvisar = await sincronizarCancelacionesPendientes(
          {
            prisma,
            proveedor,
            config,
            ahora: new Date(),
            alFallar: (error) => {
              request.log.error(
                { tipo: tipoDeError(error) },
                'no se pudo cancelar el cobro automático antes de desconectar',
              );
            },
          },
          gimnasioId,
        );
        if (sinAvisar > 0 && (await cuentaUtilizable(request, proveedor, clave))) {
          throw conflicto(
            `Todavía estamos cancelando ${sinAvisar} cobros automáticos en Mercado Pago. Intenta de nuevo en unos minutos.`,
          );
        }
      }
      await comoAdmin(request, true, (tx, quien) => desconectarCuenta(tx, quien, new Date()));
      return reply.status(204).send();
    });

    listo();
  };
}
