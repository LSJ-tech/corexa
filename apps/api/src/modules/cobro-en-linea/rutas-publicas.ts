import {
  CODIGOS_ERROR,
  esquemaCrearCobro,
  esquemaEstadoPagina,
  esquemaEstadoRevision,
  esquemaRevisarPago,
  esquemaUrlPago,
  type EstadoPagina,
  type EstadoRevision,
} from '@corexa/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { buscarEnlacePorCodigo } from '../../lib/db/sin-contexto.js';
import { ErrorApp } from '../../lib/errores.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { verificarOrigen } from '../auth/sesion-http.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { crearCobro, pagoNoDisponible, situacionDelSocio } from './cobros.js';
import { confirmarCobro, ID_DE_PAGO } from './confirmar.js';
import { gimnasioPuedeCobrar, tokenVigente } from './cuenta.js';
import { ErrorProveedorPagos, type ProveedorPagos } from './proveedor.js';

/**
 * Tope por IP de "Pagar" y de la revisión a la vuelta (cada ruta cuenta aparte): las dos pueden
 * llamar a Mercado Pago.
 */
const LIMITE_COBROS = { max: 30, timeWindow: '15 minutes' } as const;

const CODIGO_VALIDO = /^[A-Za-z0-9_-]{22}$/;
const parametros = z.object({ codigo: z.string().max(64) });
const parametrosDeCobro = parametros.extend({ cobroId: z.string().max(64) });

interface Enlace {
  enlaceId: string;
  gimnasioId: string;
  socioId: string;
  gimnasio: string;
}

function errorDePago(error: unknown): unknown {
  if (!(error instanceof ErrorProveedorPagos)) return error;
  return new ErrorApp(
    502,
    CODIGOS_ERROR.ERROR_INTERNO,
    error.transitorio
      ? 'No pudimos conectar con Mercado Pago. Intenta de nuevo en unos minutos.'
      : 'No pudimos preparar tu pago. Intenta más tarde o acércate a recepción.',
  );
}

/** En estos estados todavía puede aparecer un pago que no se ha visto. */
const POR_CONSULTAR = new Set(['creado', 'rechazado', 'vencido']);

/**
 * Lo que se le dice al socio que vuelve de pagar. Un cobro por revisar (o ya resuelto) no es
 * "no se pudo cobrar": la plata pudo salir, y no hay que invitarlo a pagar de nuevo.
 */
function estadoParaElSocio(estado: string): EstadoRevision['estado'] {
  if (estado === 'aplicado') return 'aplicado';
  return estado === 'rechazado' || estado === 'vencido' ? 'rechazado' : 'confirmando';
}

/**
 * Rutas públicas de la página de pago del socio (`/pagar/<código>`). No hay sesión: el gimnasio
 * y el socio salen del código del enlace. Un código inexistente, uno revocado, un gimnasio sin la
 * función del plan, con el cobro apagado o con la cuenta desconectada se ven exactamente igual
 * (`no_disponible`), y ninguna respuesta lleva más del socio que su nombre de pila.
 */
export function rutasPagarPublicas(
  prisma: ClienteBD,
  proveedor: ProveedorPagos | null,
  config: Config,
) {
  const clave = config.MP_CLAVE_CIFRADO;
  // El factor es 1 salvo en los E2E (ver config/env.ts).
  const limite = { ...LIMITE_COBROS, max: LIMITE_COBROS.max * config.FACTOR_LIMITES_AUTH };

  /** El enlace de un código vigente, o `null`. Revisa también el origen del panel. */
  async function enlaceDe(request: FastifyRequest, codigo: string): Promise<Enlace | null> {
    verificarOrigen(request, config);
    if (!CODIGO_VALIDO.test(codigo)) return null;
    return buscarEnlacePorCodigo(prisma, codigo);
  }

  /**
   * El código de avisos de la cuenta si el gimnasio puede cobrar ahora: su plan trae la función,
   * y la cuenta está conectada y encendida. `null` en cualquier otro caso.
   */
  async function cuentaParaCobrar(tx: ClienteTx, gimnasioId: string) {
    if (proveedor === null || clave === undefined) return null;
    if (!(await gimnasioPuedeCobrar(tx, gimnasioId))) return null;
    return tx.cuentaCobro.findFirst({ select: { codigoAviso: true } });
  }

  function sinGuardar(respuesta: FastifyReply): void {
    // Lo que ve una persona con su enlace no se guarda en cachés compartidas.
    void respuesta.header('cache-control', 'no-store');
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.get(
      '/:codigo',
      {
        config: { publica: true },
        schema: { params: parametros, response: { 200: esquemaEstadoPagina } },
      },
      async (request, respuesta): Promise<EstadoPagina> => {
        sinGuardar(respuesta);
        const enlace = await enlaceDe(request, request.params.codigo);
        if (enlace === null) return { tipo: 'no_disponible' };
        const contexto = contextoDeSistema(enlace.gimnasioId);
        const estado = await enContexto(prisma, contexto, async (tx) => {
          if ((await cuentaParaCobrar(tx, enlace.gimnasioId)) === null) return null;
          return situacionDelSocio(tx, enlace.socioId);
        });
        if (estado === null) return { tipo: 'no_disponible' };

        const { nombre, situacion } = estado;
        switch (situacion.tipo) {
          case 'recepcion':
            return { tipo: 'recepcion', gimnasio: enlace.gimnasio };
          case 'al_dia':
            return {
              tipo: 'al_dia',
              nombre,
              gimnasio: enlace.gimnasio,
              vencimiento: situacion.vencimiento,
            };
          case 'puede_pagar':
            return {
              tipo: 'puede_pagar',
              nombre,
              gimnasio: enlace.gimnasio,
              periodosMaximo: situacion.periodosMaximo,
              precioPorPeriodo: situacion.precioPorPeriodo,
              etiqueta: situacion.etiqueta,
            };
        }
      },
    );

    app.post(
      '/:codigo/cobros',
      {
        config: { publica: true, rateLimit: limite },
        schema: {
          params: parametros,
          body: esquemaCrearCobro,
          response: { 200: esquemaUrlPago },
        },
      },
      async (request, respuesta) => {
        sinGuardar(respuesta);
        const { codigo } = request.params;
        const enlace = await enlaceDe(request, codigo);
        if (enlace === null || proveedor === null || clave === undefined) {
          throw pagoNoDisponible();
        }
        const contexto = contextoDeSistema(enlace.gimnasioId);

        // 1. El cobro, con la membresía bloqueada: se confirma antes de hablar con Mercado Pago.
        const preparado = await enContexto(prisma, contexto, async (tx) => {
          const cuenta = await cuentaParaCobrar(tx, enlace.gimnasioId);
          if (cuenta === null) return null;
          const cobro = await crearCobro(tx, {
            gimnasioId: enlace.gimnasioId,
            enlaceId: enlace.enlaceId,
            socioId: enlace.socioId,
            periodos: request.body.periodos,
            ahora: new Date(),
          });
          return { cobro, codigoAviso: cuenta.codigoAviso };
        });
        if (preparado === null) throw pagoNoDisponible();
        const { cobro, codigoAviso } = preparado;
        if (cobro.urlPago !== null) return { urlPago: cobro.urlPago };

        // 2. La preferencia, fuera de toda transacción: Mercado Pago puede tardar.
        let credencial;
        let preferencia;
        try {
          credencial = await tokenVigente(prisma, contexto, proveedor, clave);
          if (credencial === null) throw pagoNoDisponible();
          preferencia = await proveedor.crearPreferencia(credencial.token, {
            referencia: cobro.id,
            titulo: `Mensualidad ${enlace.gimnasio}`,
            monto: cobro.monto,
            expiraEn: cobro.expiraEn,
            urlAviso: `${config.API_URL}/v1/cobro-en-linea/avisos/${codigoAviso}`,
            urlVuelta: `${config.APP_URL}/pagar/${codigo}/resultado`,
          });
        } catch (error) {
          throw errorDePago(error);
        }

        // 3. Se anota en el cobro. Si otra solicitud ya lo hizo, vale la de esa.
        const urlPago = await enContexto(prisma, contexto, async (tx) => {
          const { count } = await tx.cobroEnLinea.updateMany({
            where: { id: cobro.id, urlPago: null },
            data: { preferenciaId: preferencia.preferenciaId, urlPago: preferencia.urlPago },
          });
          if (count === 1) return preferencia.urlPago;
          const guardado = await tx.cobroEnLinea.findUnique({
            where: { id: cobro.id },
            select: { urlPago: true },
          });
          return guardado?.urlPago ?? preferencia.urlPago;
        });
        return { urlPago };
      },
    );

    // El socio vuelve de Mercado Pago: se consulta su pago por si el aviso no ha llegado.
    app.post(
      '/:codigo/cobros/:cobroId/revisar',
      {
        config: { publica: true, rateLimit: limite },
        schema: {
          params: parametrosDeCobro,
          body: esquemaRevisarPago,
          response: { 200: esquemaEstadoRevision },
        },
      },
      async (request, respuesta) => {
        sinGuardar(respuesta);
        const { codigo } = request.params;
        // En minúsculas, como se guarda y como lo lleva la referencia de sus pagos.
        const cobroId = request.params.cobroId.toLowerCase();
        // El número del pago es solo una pista, y si viene mal escrito se ignora.
        const { pagoProveedorId } = request.body;
        const pista =
          pagoProveedorId !== undefined && ID_DE_PAGO.test(pagoProveedorId)
            ? { pagoProveedorId }
            : {};
        const enlace = await enlaceDe(request, codigo);
        if (
          enlace === null ||
          proveedor === null ||
          clave === undefined ||
          !z.uuid().safeParse(cobroId).success
        ) {
          throw pagoNoDisponible();
        }
        // Sin revisar el plan ni si el cobro está encendido: la plata ya pudo llegar.
        const leer = () =>
          enContexto(prisma, contextoDeSistema(enlace.gimnasioId), (tx) =>
            tx.cobroEnLinea.findFirst({
              where: { id: cobroId, enlaceId: enlace.enlaceId },
              select: { estado: true },
            }),
          );
        const antes = await leer();
        if (antes === null) throw pagoNoDisponible();
        if (!POR_CONSULTAR.has(antes.estado)) return { estado: estadoParaElSocio(antes.estado) };

        try {
          await confirmarCobro(
            { prisma, proveedor, config, ahora: new Date() },
            { gimnasioId: enlace.gimnasioId, cobroId, ...pista },
          );
        } catch (error) {
          // Si Mercado Pago no responde, se sigue confirmando: el aviso o la tarea lo harán.
          if (!(error instanceof ErrorProveedorPagos)) throw error;
        }
        const despues = await leer();
        return { estado: estadoParaElSocio(despues?.estado ?? antes.estado) };
      },
    );

    listo();
  };
}
