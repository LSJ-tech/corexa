import {
  CODIGOS_ERROR,
  esquemaEncenderWhatsapp,
  esquemaEstadoWhatsapp,
  esquemaPruebaWhatsapp,
  esquemaUrlConexion,
  esquemaVueltaWhatsapp,
  TEXTO_PROBLEMA_WHATSAPP,
  type EstadoWhatsapp,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { buscarGimnasioPorNumeroWhatsapp } from '../../lib/db/sin-contexto.js';
import { conflicto, demasiadasSolicitudes, ErrorApp, prohibido } from '../../lib/errores.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import { leerState } from '../../lib/state-conexion.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { rechazarSoporte } from '../cobro-en-linea/cuenta.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { exigirFuncion, funcionesDelGimnasio } from '../plataforma/funciones.js';
import type { EnvioWhatsapp } from './canal-gimnasio.js';
import { activarNumero, errorDeMeta, leerNumeroElegido } from './conexion.js';
import {
  cambiarEncendida,
  claveDe,
  consumirState,
  desconectarCuenta,
  desuscribirSiNadieMasLaUsa,
  exigirConectada,
  guardarConexion,
  iniciarConexion,
  leerEstadoWhatsapp,
  numeroOcupado,
  prepararPin,
  type CuentaSoltada,
  type Quien,
} from './cuenta.js';
import { ErrorProveedorWhatsapp } from './errores.js';
import { revisarMensajes } from './mensajes.js';
import { anotarProblema, problemaDeCuenta } from './problema.js';
import { enviarPrueba } from './prueba.js';

/** Por gimnasio y no por IP: cada prueba es un mensaje que Meta le cobra. */
const LIMITE_PRUEBA = { max: 5, timeWindow: '1 hour' } as const;
const LIMITE_REVISAR = { max: 10, timeWindow: '1 hour' } as const;

export interface DependenciasCuentaWhatsapp {
  config: Config;
  canales: Pick<Canales, 'correo' | 'correoPermitido'>;
  /** `null`: la instalación no puede enviar WhatsApp. */
  whatsapp: EnvioWhatsapp | null;
}

function stateNoValido(): ErrorApp {
  return new ErrorApp(
    400,
    CODIGOS_ERROR.SOLICITUD_INVALIDA,
    'La conexión de WhatsApp no es válida o ya venció. Vuelve a intentarlo.',
  );
}

/**
 * Conectar el WhatsApp del gimnasio, probarlo, encenderlo y desconectarlo. Solo el
 * administrador (no el soporte de COREXA) y, salvo ver el estado, apagar y desconectar, con la
 * función `whatsapp_automatico` en el plan. Ninguna respuesta lleva la clave ni el PIN.
 */
export function rutasCuentaWhatsapp(prisma: ClienteBD, opciones: DependenciasCuentaWhatsapp) {
  const { config, canales, whatsapp } = opciones;
  const configurar = requierePermiso('whatsapp.configurar');

  function servicio(): EnvioWhatsapp {
    if (whatsapp === null) {
      throw conflicto('WhatsApp no está disponible por ahora. Intenta más tarde.');
    }
    return whatsapp;
  }

  function comoAdmin<T>(
    request: FastifyRequest,
    exigirPlan: boolean,
    operacion: (tx: ClienteTx, quien: Quien) => Promise<T>,
  ): Promise<T> {
    const identidad = identidadDe(request);
    return enContexto(prisma, contextoDe(identidad), async (tx) => {
      const { gimnasioId, usuarioId } = identidad;
      if (gimnasioId === null) throw prohibido();
      await rechazarSoporte(tx, usuarioId, 'El soporte no puede cambiar el WhatsApp del gimnasio.');
      if (exigirPlan) await exigirFuncion(tx, 'whatsapp_automatico');
      return operacion(tx, { gimnasioId, usuarioId });
    });
  }

  const estadoDe = (request: FastifyRequest): Promise<EstadoWhatsapp> =>
    comoAdmin(request, false, async (tx, { gimnasioId }) => {
      const incluida = (await funcionesDelGimnasio(tx)).includes('whatsapp_automatico');
      const disponible = whatsapp !== null;
      return leerEstadoWhatsapp(tx, gimnasioId, { incluida, disponible }, new Date());
    });

  const anotarFalla = (request: FastifyRequest, mensaje: string) => (error: unknown) => {
    // Solo el tipo: el error puede traer datos de la consulta.
    request.log.error({ tipo: tipoDeError(error) }, mensaje);
  };

  async function soltar(
    request: FastifyRequest,
    gimnasioId: string,
    soltada: CuentaSoltada | null,
  ): Promise<void> {
    if (soltada === null || whatsapp === null) return;
    await desuscribirSiNadieMasLaUsa(
      {
        prisma,
        proveedor: whatsapp.proveedor,
        claveCifrado: whatsapp.clave,
        alFallar: anotarFalla(request, 'no se pudo dejar de recibir los avisos de Meta'),
      },
      gimnasioId,
      soltada,
    );
  }

  /** La cuenta de Meta conectada y su clave. */
  async function cuentaDeMeta(request: FastifyRequest) {
    const { clave } = servicio();
    return comoAdmin(request, true, async (tx, { gimnasioId }) => {
      const cuenta = await exigirConectada(tx, gimnasioId);
      return { gimnasioId, wabaId: cuenta.wabaId, token: claveDe(cuenta, clave) };
    });
  }

  /** Un código de la cuenta deja el problema anotado, igual que si fallara un envío. */
  async function revisar(
    request: FastifyRequest,
    gimnasioId: string,
    cuenta: { token: string; wabaId: string },
  ): Promise<void> {
    const { proveedor, appUrl } = servicio();
    try {
      await revisarMensajes({ prisma, proveedor }, gimnasioId, cuenta);
    } catch (error) {
      if (!(error instanceof ErrorProveedorWhatsapp) || error.tipo !== 'cuenta') {
        throw errorDeMeta(error);
      }
      const problema = problemaDeCuenta(error.codigo);
      const alFallar = anotarFalla(request, 'no se pudo avisar un problema de WhatsApp');
      const deps = { prisma, canales, appUrl, alFallar };
      await anotarProblema(deps, gimnasioId, problema, new Date());
      throw conflicto(TEXTO_PROBLEMA_WHATSAPP[problema]);
    }
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    /** Cuenta por gimnasio; corre después de revisar el permiso. */
    function limitePorGimnasio(limite: { max: number; timeWindow: string }) {
      const revisar = instancia.createRateLimit({
        ...limite,
        max: limite.max * config.FACTOR_LIMITES_AUTH,
        keyGenerator: (request: FastifyRequest) => identidadDe(request).gimnasioId ?? '',
      });
      return async (request: FastifyRequest): Promise<void> => {
        const resultado = await revisar(request);
        if (!resultado.isAllowed && resultado.isExceeded) throw demasiadasSolicitudes();
      };
    }

    app.get(
      '/estado',
      { preHandler: configurar, schema: { response: { 200: esquemaEstadoWhatsapp } } },
      estadoDe,
    );

    app.post(
      '/conexion',
      { preHandler: configurar, schema: { response: { 200: esquemaUrlConexion } } },
      async (request) => {
        const url = await comoAdmin(request, true, (tx, quien) => {
          servicio();
          return iniciarConexion(tx, quien, {
            secreto: config.JWT_ACCESS_SECRET,
            conectarUrl: config.CONECTAR_URL,
            ahora: new Date(),
          });
        });
        return { url };
      },
    );

    app.post(
      '/conexion/vuelta',
      {
        preHandler: configurar,
        schema: { body: esquemaVueltaWhatsapp, response: { 200: esquemaEstadoWhatsapp } },
      },
      async (request) => {
        const { state, code, wabaId, phoneNumberId } = request.body;

        // Primero se gasta el state (un solo uso, y solo de quien lo pidió). Nada de lo que se
        // habla con Meta va dentro de una transacción.
        const { quien, envio } = await comoAdmin(request, true, async (tx, quien) => {
          const envio = servicio();
          const datos = leerState(state, config.JWT_ACCESS_SECRET, new Date());
          if (
            datos?.ambito !== 'whatsapp' ||
            datos.gimnasioId !== quien.gimnasioId ||
            datos.usuarioId !== quien.usuarioId ||
            !(await consumirState(tx, datos, new Date()))
          ) {
            throw stateNoValido();
          }
          return { quien, envio };
        });
        const { gimnasioId } = quien;
        const { proveedor, clave } = envio;

        const { token, numero } = await leerNumeroElegido(proveedor, {
          code,
          wabaId,
          phoneNumberId,
        });
        const dueno = await buscarGimnasioPorNumeroWhatsapp(prisma, numero.id);
        if (dueno !== null && dueno !== gimnasioId) throw numeroOcupado();

        const pin = await comoAdmin(request, true, (tx) =>
          prepararPin(tx, { gimnasioId, phoneNumberId: numero.id, claveCifrado: clave }),
        );
        await activarNumero(proveedor, { token, wabaId, phoneNumberId: numero.id, pin });
        const soltada = await comoAdmin(request, true, (tx) =>
          guardarConexion(
            tx,
            quien,
            {
              wabaId,
              phoneNumberId: numero.id,
              numeroVisible: numero.numeroVisible,
              token,
              claveCifrado: clave,
            },
            new Date(),
          ),
        );
        await soltar(request, gimnasioId, soltada);

        try {
          await revisarMensajes({ prisma, proveedor }, gimnasioId, { token, wabaId });
        } catch (error) {
          // La conexión ya quedó: se completan con "revisar".
          anotarFalla(request, 'no se pudieron crear los mensajes de WhatsApp')(error);
        }
        return estadoDe(request);
      },
    );

    app.post(
      '/mensajes/revisar',
      {
        preHandler: [configurar, limitePorGimnasio(LIMITE_REVISAR)],
        schema: { response: { 200: esquemaEstadoWhatsapp } },
      },
      async (request) => {
        const { gimnasioId, ...cuenta } = await cuentaDeMeta(request);
        await revisar(request, gimnasioId, cuenta);
        return estadoDe(request);
      },
    );

    app.post(
      '/prueba',
      {
        preHandler: [configurar, limitePorGimnasio(LIMITE_PRUEBA)],
        schema: { body: esquemaPruebaWhatsapp, response: { 200: esquemaEstadoWhatsapp } },
      },
      async (request) => {
        const { gimnasioId } = await comoAdmin(request, true, (_tx, quien) =>
          Promise.resolve(quien),
        );
        await enviarPrueba(
          {
            prisma,
            canales,
            whatsapp: servicio(),
            alFallar: anotarFalla(request, 'no se pudo anotar un problema de WhatsApp'),
          },
          gimnasioId,
          request.body.celular,
        );
        return estadoDe(request);
      },
    );

    app.put(
      '/encendida',
      {
        preHandler: configurar,
        schema: { body: esquemaEncenderWhatsapp, response: { 200: esquemaEstadoWhatsapp } },
      },
      async (request) => {
        const { encendida } = request.body;
        await comoAdmin(request, encendida, (tx, quien) => {
          if (encendida) servicio();
          return cambiarEncendida(tx, quien, encendida, new Date());
        });
        return estadoDe(request);
      },
    );

    // Sin exigir el plan: un gimnasio que bajó de plan tiene que poder borrar su clave.
    app.delete('/conexion', { preHandler: configurar }, async (request, reply) => {
      const { gimnasioId, soltada } = await comoAdmin(request, false, async (tx, quien) => ({
        gimnasioId: quien.gimnasioId,
        soltada: await desconectarCuenta(tx, quien, new Date()),
      }));
      await soltar(request, gimnasioId, soltada);
      return reply.status(204).send();
    });

    listo();
  };
}
