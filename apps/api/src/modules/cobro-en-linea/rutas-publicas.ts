import {
  CODIGOS_ERROR,
  esquemaCancelarAutomatico,
  esquemaCobroCancelado,
  esquemaCrearCobro,
  esquemaEstadoInscripcion,
  esquemaEstadoPagina,
  esquemaEstadoRevision,
  esquemaInscripcionAutomatica,
  esquemaRevisarPago,
  esquemaUrlInscripcion,
  esquemaUrlPago,
  type AutomaticoActivo,
  type AutomaticoPagina,
  type EstadoInscripcion,
  type EstadoPagina,
  type EstadoRevision,
} from '@corexa/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import {
  enContexto,
  esViolacionDeUnicidad,
  type ClienteBD,
  type ClienteTx,
} from '../../lib/db/index.js';
import { buscarEnlacePorCodigo } from '../../lib/db/sin-contexto.js';
import { conflicto, ErrorApp } from '../../lib/errores.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import { verificarOrigen } from '../auth/sesion-http.js';
import {
  cancelarDesdeSocio,
  cobroVigenteDelSocio,
  inscribir,
  opcionAutomatica,
} from '../cobro-automatico/inscripcion.js';
import {
  refrescarConLectura,
  refrescarDesdeProveedor,
  sincronizarSuscripcion,
  type DependenciasSincronizacion,
} from '../cobro-automatico/sincronizar.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { crearCobro, pagoNoDisponible, situacionDelSocio, type Situacion } from './cobros.js';
import { confirmarCobro, ID_DE_PAGO } from './confirmar.js';
import { gimnasioPuedeCobrar, gimnasioPuedeCobrarAutomatico, tokenVigente } from './cuenta.js';
import { ErrorProveedorPagos, type ProveedorPagos } from './proveedor.js';

/**
 * Tope por IP de "Pagar" y de la revisión a la vuelta (cada ruta cuenta aparte): las dos pueden
 * llamar a Mercado Pago.
 */
const LIMITE_COBROS = { max: 30, timeWindow: '15 minutes' } as const;

const MENSAJE_YA_ACTIVO = 'Tu cobro automático ya está activo.';

/** Entre dos consultas a Mercado Pago de la misma inscripción pendiente, al abrir la página. */
const MS_ENTRE_CONSULTAS = 5_000;
const MAXIMO_CONSULTAS_RECORDADAS = 1_000;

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

function sinGuardar(respuesta: FastifyReply): void {
  // Lo que ve una persona con su enlace no se guarda en cachés compartidas.
  void respuesta.header('cache-control', 'no-store');
}

/** Lo que la página leyó del socio: el estado normal, o solo el cobro automático que puede cancelar. */
type LecturaPagina =
  | {
      tipo: 'solo_cancelar';
      nombre: string;
      automatico: AutomaticoActivo;
      pendienteId?: undefined;
    }
  | {
      tipo: 'normal';
      nombre: string;
      situacion: Situacion;
      automatico: AutomaticoPagina | null;
      pendienteId: string | undefined;
    };

/**
 * El cobro automático que ve el socio. Uno en curso se ve siempre, aunque el gimnasio ya no lo
 * ofrezca: el socio tiene que poder cancelarlo. Inscribirse o ponerse al día, en cambio, solo si
 * el gimnasio lo ofrece y puede pagar en línea.
 */
async function automaticoDe(
  tx: ClienteTx,
  enlace: Enlace,
  situacion: Situacion,
): Promise<AutomaticoPagina | null> {
  const vigente = await cobroVigenteDelSocio(tx, enlace.socioId);
  if (vigente !== null) return vigente;
  if (situacion.tipo === 'recepcion') return null;
  if (!(await gimnasioPuedeCobrarAutomatico(tx, enlace.gimnasioId))) return null;
  return opcionAutomatica(tx, enlace.socioId);
}

/** Una inscripción que sigue pendiente en Mercado Pago y la dirección para terminarla. */
interface InscripcionVerificada {
  suscripcionId: string;
  urlInscripcion: string;
}

/**
 * La inscripción, con la membresía bloqueada: se confirma antes de crear nada en Mercado Pago.
 * Devuelve también las que se descartaron.
 */
async function guardarInscripcion(
  deps: DependenciasSincronizacion,
  enlace: Enlace,
  correo: string,
  verificada: InscripcionVerificada | undefined,
) {
  try {
    return await enContexto(deps.prisma, contextoDeSistema(enlace.gimnasioId), async (tx) => {
      // Se vuelve a mirar con lo que hay ahora: el gimnasio pudo apagar el cobro automático o
      // perder la función desde que se revisó la inscripción anterior.
      if (!(await gimnasioPuedeCobrarAutomatico(tx, enlace.gimnasioId))) {
        throw pagoNoDisponible();
      }
      const suscripcion = await inscribir(tx, {
        gimnasioId: enlace.gimnasioId,
        enlaceId: enlace.enlaceId,
        socioId: enlace.socioId,
        correo,
        ahora: deps.ahora,
        ...(verificada === undefined
          ? {}
          : { verificada: { suscripcionId: verificada.suscripcionId } }),
      });
      // Las que se descartaron (una inscripción anterior): hay que cancelarlas en Mercado Pago.
      const descartadas = await tx.suscripcionCobro.findMany({
        where: {
          membresiaId: suscripcion.membresiaId,
          estado: 'cancelada',
          desalineada: true,
        },
        select: { id: true },
      });
      return { suscripcion, descartadas };
    });
  } catch (error) {
    // Una activación que se cruzó con esta inscripción (índice de una sola vigente).
    if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_YA_ACTIVO);
    throw error;
  }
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

  /** Cada socio se consulta a Mercado Pago a lo más una vez cada pocos segundos. */
  const ultimaConsulta = new Map<string, number>();
  function toca(suscripcionId: string): boolean {
    const ahora = Date.now();
    const antes = ultimaConsulta.get(suscripcionId);
    if (antes !== undefined && ahora - antes < MS_ENTRE_CONSULTAS) return false;
    if (ultimaConsulta.size >= MAXIMO_CONSULTAS_RECORDADAS) ultimaConsulta.clear();
    ultimaConsulta.set(suscripcionId, ahora);
    return true;
  }

  /** Lo que hace falta para hablar con Mercado Pago a nombre del gimnasio; `null` si no hay servicio. */
  function sincronizacion(request: FastifyRequest): DependenciasSincronizacion | null {
    if (proveedor === null || clave === undefined) return null;
    return {
      prisma,
      proveedor,
      config,
      ahora: new Date(),
      alFallar: (error) => {
        request.log.error(
          { tipo: tipoDeError(error) },
          'no se pudo sincronizar el cobro automático',
        );
      },
    };
  }

  /**
   * ¿Hay una inscripción sin terminar que ya existe en Mercado Pago? Antes de reutilizarla o
   * descartarla se le pregunta a Mercado Pago (fuera de transacción): el socio pudo haberla
   * autorizado hace un momento, y el aviso o la página todavía no se enteran. Lanza si el gimnasio
   * no puede cobrar, si Mercado Pago no responde o si ya quedó activada.
   */
  async function inscripcionVerificada(
    deps: DependenciasSincronizacion,
    enlace: Enlace,
  ): Promise<InscripcionVerificada | undefined> {
    const previa = await enContexto(prisma, contextoDeSistema(enlace.gimnasioId), async (tx) => {
      if ((await cuentaParaCobrar(tx, enlace.gimnasioId)) === null) return null;
      if (!(await gimnasioPuedeCobrarAutomatico(tx, enlace.gimnasioId))) return null;
      const pendiente = await tx.suscripcionCobro.findFirst({
        where: {
          estado: 'pendiente',
          proveedorSuscripcionId: { not: null },
          membresia: { socioId: enlace.socioId },
        },
        select: { id: true },
      });
      return { id: pendiente?.id };
    });
    if (previa === null) throw pagoNoDisponible();
    if (previa.id === undefined) return undefined;
    let lectura;
    try {
      lectura = await refrescarConLectura(deps, enlace.gimnasioId, previa.id);
    } catch (error) {
      if (!(error instanceof ErrorProveedorPagos)) throw error;
      deps.alFallar?.(error);
      throw new ErrorApp(
        502,
        CODIGOS_ERROR.ERROR_INTERNO,
        'No pudimos revisar tu inscripción anterior. Intenta de nuevo en unos minutos.',
      );
    }
    if (lectura.resultado === 'activada') throw conflicto(MENSAJE_YA_ACTIVO);
    const { remota } = lectura;
    if (remota?.estado !== 'pendiente' || remota.urlInscripcion === null) return undefined;
    return { suscripcionId: previa.id, urlInscripcion: remota.urlInscripcion };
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
        const leer = () =>
          enContexto(prisma, contexto, async (tx): Promise<LecturaPagina | null> => {
            const actual = await situacionDelSocio(tx, enlace.socioId);
            if (actual === null) return null;
            const puedeCobrar = (await cuentaParaCobrar(tx, enlace.gimnasioId)) !== null;
            // Sin pago en línea (o pasando por recepción) no se ofrece nada, pero un cobro automático
            // en curso se puede cancelar: el socio no depende de lo que el gimnasio ofrezca.
            if (!puedeCobrar || actual.situacion.tipo === 'recepcion') {
              const vigente = await cobroVigenteDelSocio(tx, enlace.socioId);
              if (vigente !== null) {
                return { tipo: 'solo_cancelar', nombre: actual.nombre, automatico: vigente };
              }
              return puedeCobrar
                ? { tipo: 'normal', ...actual, automatico: null, pendienteId: undefined }
                : null;
            }
            const automatico = await automaticoDe(tx, enlace, actual.situacion);
            // Una inscripción que el socio pudo terminar en Mercado Pago sin que haya llegado el aviso.
            const pendiente =
              automatico === null
                ? null
                : await tx.suscripcionCobro.findFirst({
                    where: {
                      estado: 'pendiente',
                      proveedorSuscripcionId: { not: null },
                      membresia: { socioId: enlace.socioId },
                    },
                    select: { id: true },
                  });
            return { tipo: 'normal', ...actual, automatico, pendienteId: pendiente?.id };
          });
        let estado = await leer();
        const deps = sincronizacion(request);
        if (estado?.pendienteId !== undefined && deps !== null && toca(estado.pendienteId)) {
          try {
            const refresco = await refrescarDesdeProveedor(
              deps,
              enlace.gimnasioId,
              estado.pendienteId,
            );
            if (refresco !== 'sin_cambios') estado = await leer();
          } catch (error) {
            // Si Mercado Pago no responde, la página se ve igual: el aviso o la tarea lo harán.
            if (!(error instanceof ErrorProveedorPagos)) throw error;
          }
        }
        if (estado === null) return { tipo: 'no_disponible' };
        if (estado.tipo === 'solo_cancelar') {
          return {
            tipo: 'solo_cancelar',
            nombre: estado.nombre,
            gimnasio: enlace.gimnasio,
            automatico: estado.automatico,
          };
        }

        const { nombre, situacion, automatico } = estado;
        switch (situacion.tipo) {
          case 'recepcion':
            return { tipo: 'recepcion', gimnasio: enlace.gimnasio };
          case 'al_dia':
            return {
              tipo: 'al_dia',
              nombre,
              gimnasio: enlace.gimnasio,
              vencimiento: situacion.vencimiento,
              automatico,
            };
          case 'puede_pagar':
            return {
              tipo: 'puede_pagar',
              nombre,
              gimnasio: enlace.gimnasio,
              periodosMaximo: situacion.periodosMaximo,
              precioPorPeriodo: situacion.precioPorPeriodo,
              etiqueta: situacion.etiqueta,
              automatico,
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

    // El socio inscribe su tarjeta: se deja la inscripción, se crea en Mercado Pago y se le manda allá.
    app.post(
      '/:codigo/automatico',
      {
        config: { publica: true, rateLimit: limite },
        schema: {
          params: parametros,
          body: esquemaInscripcionAutomatica,
          response: { 200: esquemaUrlInscripcion },
        },
      },
      async (request, respuesta) => {
        sinGuardar(respuesta);
        const enlace = await enlaceDe(request, request.params.codigo);
        const deps = sincronizacion(request);
        if (enlace === null || deps === null) throw pagoNoDisponible();

        // 1. ¿Quedó una inscripción sin terminar que se pueda reutilizar?
        const verificada = await inscripcionVerificada(deps, enlace);

        // 2. La inscripción: se confirma antes de crear nada allá.
        const preparada = await guardarInscripcion(deps, enlace, request.body.correo, verificada);

        // 3. Mercado Pago, fuera de toda transacción. Una inscripción que sigue pendiente allá se
        // reutiliza con la dirección que Mercado Pago acaba de dar.
        const reutilizada = preparada.suscripcion.id === verificada?.suscripcionId;
        const { urlInscripcion } = reutilizada
          ? { urlInscripcion: verificada.urlInscripcion }
          : await sincronizarSuscripcion(deps, enlace.gimnasioId, preparada.suscripcion.id);
        for (const { id } of preparada.descartadas) {
          await sincronizarSuscripcion(deps, enlace.gimnasioId, id);
        }
        if (urlInscripcion === null) {
          throw new ErrorApp(
            502,
            CODIGOS_ERROR.ERROR_INTERNO,
            'No pudimos preparar tu inscripción. Intenta de nuevo en unos minutos.',
          );
        }
        return { urlInscripcion };
      },
    );

    // El socio vuelve de Mercado Pago a inscribir su tarjeta: se le pregunta a Mercado Pago, sin
    // fiarse de lo que diga la dirección, y se le dice si quedó activado, se está confirmando o no
    // se pudo. Una falla de Mercado Pago es "confirmando": no prueba que la inscripción haya fallado.
    app.post(
      '/:codigo/automatico/revisar',
      {
        config: { publica: true, rateLimit: limite },
        schema: {
          params: parametros,
          body: esquemaCancelarAutomatico,
          response: { 200: esquemaEstadoInscripcion },
        },
      },
      async (request, respuesta): Promise<EstadoInscripcion> => {
        sinGuardar(respuesta);
        const enlace = await enlaceDe(request, request.params.codigo);
        const deps = sincronizacion(request);
        if (enlace === null || deps === null) throw pagoNoDisponible();

        // Sin revisar el plan ni si el cobro automático sigue encendido: el socio ya pudo autorizar.
        const leer = () =>
          enContexto(prisma, contextoDeSistema(enlace.gimnasioId), async (tx) => {
            const delSocio = { membresia: { socioId: enlace.socioId } };
            const activa = await tx.suscripcionCobro.findFirst({
              where: { estado: { in: ['activa', 'pausada'] }, ...delSocio },
              select: { id: true },
            });
            if (activa !== null) return { estado: 'activado' as const };
            const pendiente = await tx.suscripcionCobro.findFirst({
              where: { estado: 'pendiente', proveedorSuscripcionId: { not: null }, ...delSocio },
              select: { id: true },
            });
            return pendiente === null
              ? { estado: 'no_activado' as const }
              : { estado: 'confirmando' as const, id: pendiente.id };
          });

        const antes = await leer();
        if (antes.estado !== 'confirmando' || !toca(antes.id)) return { estado: antes.estado };
        try {
          await refrescarDesdeProveedor(deps, enlace.gimnasioId, antes.id);
        } catch (error) {
          if (!(error instanceof ErrorProveedorPagos)) throw error;
          deps.alFallar?.(error);
        }
        return { estado: (await leer()).estado };
      },
    );

    // El socio cancela cuando quiera, sin pedir permiso: no depende de que el cobro siga encendido.
    app.post(
      '/:codigo/automatico/cancelar',
      {
        config: { publica: true, rateLimit: limite },
        schema: {
          params: parametros,
          body: esquemaCancelarAutomatico,
          response: { 200: esquemaCobroCancelado },
        },
      },
      async (request, respuesta) => {
        sinGuardar(respuesta);
        const enlace = await enlaceDe(request, request.params.codigo);
        if (enlace === null) throw pagoNoDisponible();

        const canceladas = await enContexto(prisma, contextoDeSistema(enlace.gimnasioId), (tx) =>
          cancelarDesdeSocio(tx, {
            gimnasioId: enlace.gimnasioId,
            enlaceId: enlace.enlaceId,
            socioId: enlace.socioId,
            ahora: new Date(),
          }),
        );
        // Si Mercado Pago no responde, la fila queda `desalineada` y la tarea la cancela allá.
        const deps = sincronizacion(request);
        if (deps !== null) {
          for (const { id } of canceladas) {
            await sincronizarSuscripcion(deps, enlace.gimnasioId, id);
          }
        }
        return { cancelado: true as const };
      },
    );

    listo();
  };
}
