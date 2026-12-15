import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  ESTADOS_COBRO_CONSULTABLES,
  esquemaFiltroCobros,
  esquemaListaCobros,
  esquemaParamId,
  esquemaResolverCobro,
  esquemaRespuestaCobro,
  esquemaTotalCobrosPorRevisar,
  type CobroEnLinea,
  type EstadoCobro,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { conflicto, ErrorApp, noEncontrado, prohibido } from '../../lib/errores.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { funcionesDelGimnasio } from '../plataforma/funciones.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { confirmarCobro } from './confirmar.js';
import { servicioNoDisponible, tokenVigente } from './cuenta.js';
import { turnoDelSocio } from './enlaces.js';
import { ErrorProveedorPagos, type ProveedorPagos } from './proveedor.js';

/**
 * Los cobros en línea que mira el equipo del gimnasio: la lista, cuántos quedan por revisar,
 * volver a consultar uno a Mercado Pago y marcarlo como resuelto.
 *
 * No exigen la función del plan: la plata ya llegó y tiene que poder manejarse aunque el gimnasio
 * haya bajado de plan. De Mercado Pago solo sale el número de operación.
 */

/** Cuántos días de cobros muestra la lista además de los que están por revisar. */
const DIAS_EN_LISTA = 30;
const MAXIMO_EN_LISTA = 200;
const MS_POR_DIA = 86_400_000;
/** Lo que queda en la nota si los datos del socio ya se eliminaron (la misma marca que usa la base). */
const NOTA_ELIMINADA = '(eliminado)';

const CAMPOS = {
  id: true,
  monto: true,
  periodos: true,
  creadoEn: true,
  estado: true,
  motivo: true,
  proveedorPagoId: true,
  suscripcionId: true,
  nota: true,
  resueltoEn: true,
  resueltoPor: { select: { nombre: true } },
  membresia: {
    select: { socio: { select: { id: true, nombre: true, apellido: true, eliminadoEn: true } } },
  },
} as const;

interface Fila {
  id: string;
  monto: number;
  periodos: number;
  creadoEn: Date;
  estado: string;
  motivo: string | null;
  proveedorPagoId: string | null;
  suscripcionId: string | null;
  nota: string | null;
  resueltoEn: Date | null;
  resueltoPor: { nombre: string } | null;
  membresia: {
    socio: { id: string; nombre: string; apellido: string; eliminadoEn: Date | null };
  };
}

function aCobro({ membresia: { socio }, ...fila }: Fila): CobroEnLinea {
  return {
    id: fila.id,
    socio: {
      id: socio.id,
      nombre: socio.nombre,
      apellido: socio.apellido,
      eliminado: socio.eliminadoEn !== null,
    },
    monto: fila.monto,
    periodos: fila.periodos,
    creadoEn: fila.creadoEn.toISOString(),
    // La base solo admite estos estados (CHECK).
    estado: fila.estado as EstadoCobro,
    motivo: fila.motivo,
    numeroOperacion: fila.proveedorPagoId,
    automatico: fila.suscripcionId !== null,
    nota: fila.nota,
    resueltoPor: fila.resueltoPor?.nombre ?? null,
    resueltoEn: fila.resueltoEn?.toISOString() ?? null,
  };
}

/** El cobro del gimnasio del contexto, o 404: el de otro gimnasio no existe aquí. */
async function buscarCobro(tx: ClienteTx, id: string): Promise<CobroEnLinea> {
  const fila = await tx.cobroEnLinea.findUnique({ where: { id }, select: CAMPOS });
  if (fila === null) throw noEncontrado('No encontramos ese cobro.');
  return aCobro(fila);
}

/** Con `estado`, los de ese estado; sin él, lo que hay por revisar y lo de los últimos días. */
async function listarCobros(
  tx: ClienteTx,
  gimnasioId: string,
  estado: EstadoCobro | undefined,
  ahora: Date,
): Promise<CobroEnLinea[]> {
  const orderBy = [{ creadoEn: 'desc' as const }, { id: 'desc' as const }];
  if (estado !== undefined) {
    const filas = await tx.cobroEnLinea.findMany({
      select: CAMPOS,
      orderBy,
      where: { gimnasioId, estado },
      // Lo que está por revisar se muestra completo.
      ...(estado === 'por_revisar' ? {} : { take: MAXIMO_EN_LISTA }),
    });
    return filas.map(aCobro);
  }
  const porRevisar = await tx.cobroEnLinea.findMany({
    select: CAMPOS,
    orderBy,
    where: { gimnasioId, estado: 'por_revisar' },
  });
  const recientes = await tx.cobroEnLinea.findMany({
    select: CAMPOS,
    orderBy,
    where: {
      gimnasioId,
      estado: { not: 'por_revisar' },
      creadoEn: { gte: new Date(ahora.getTime() - DIAS_EN_LISTA * MS_POR_DIA) },
    },
    take: MAXIMO_EN_LISTA,
  });
  return [...porRevisar, ...recientes].map(aCobro);
}

/** `por_revisar` → `resuelto`, con la nota de quien lo resolvió. */
async function resolverCobro(
  tx: ClienteTx,
  p: { gimnasioId: string; usuarioId: string; cobroId: string; nota: string },
): Promise<CobroEnLinea> {
  const { socio, monto } = await buscarCobro(tx, p.cobroId);
  // Se turna con la eliminación de los datos del socio: o la nota se escribe antes y la
  // eliminación la redacta, o aquí ya se ve eliminado y no se guarda.
  await turnoDelSocio(tx, socio.id);
  const { eliminadoEn } = await tx.socio.findUniqueOrThrow({
    where: { id: socio.id },
    select: { eliminadoEn: true },
  });
  const { count } = await tx.cobroEnLinea.updateMany({
    where: { id: p.cobroId, estado: 'por_revisar' },
    data: {
      estado: 'resuelto',
      nota: eliminadoEn === null ? p.nota : NOTA_ELIMINADA,
      resueltoPorId: p.usuarioId,
      resueltoEn: new Date(),
    },
  });
  if (count === 0) throw conflicto('Este cobro no está por revisar.');
  // La nota es texto libre: no se copia a la auditoría.
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_RESOLVER,
    entidad: 'cobro_en_linea',
    entidadId: p.cobroId,
    datos: { socioId: socio.id, monto },
  });
  return buscarCobro(tx, p.cobroId);
}

export function rutasRevisionCobros(
  prisma: ClienteBD,
  proveedor: ProveedorPagos | null,
  config: Config,
) {
  const permiso = requierePermiso('cobro_en_linea.revisar');

  function comoEquipo<T>(
    request: FastifyRequest,
    operacion: (tx: ClienteTx, quien: { gimnasioId: string; usuarioId: string }) => Promise<T>,
  ): Promise<T> {
    const identidad = identidadDe(request);
    const { gimnasioId, usuarioId } = identidad;
    if (gimnasioId === null) throw prohibido();
    return enContexto(prisma, contextoDe(identidad), (tx) =>
      operacion(tx, { gimnasioId, usuarioId }),
    );
  }

  /** Le pregunta a Mercado Pago por un cobro y lo deja como corresponda. */
  async function consultarAhora(request: FastifyRequest, cobroId: string): Promise<void> {
    const clave = config.MP_CLAVE_CIFRADO;
    if (proveedor === null || clave === undefined) throw servicioNoDisponible();
    const { gimnasioId } = identidadDe(request);
    if (gimnasioId === null) throw prohibido();
    try {
      // Fuera de toda transacción: renueva el token si hace falta y consulta al proveedor.
      // Sin token no se le puede preguntar nada (cuenta sin conectar, o Mercado Pago rechazó la
      // renovación): se dice, en vez de responder como si no hubiera novedades.
      const credencial = await tokenVigente(
        prisma,
        contextoDeSistema(gimnasioId),
        proveedor,
        clave,
        { incluirApagada: true },
      );
      if (credencial === null) {
        throw conflicto(
          'No se pudo consultar a Mercado Pago. El administrador tiene que volver a conectar ' +
            'Mercado Pago en Configuración.',
        );
      }
      await confirmarCobro(
        { prisma, proveedor, config, ahora: new Date() },
        { gimnasioId, cobroId },
      );
    } catch (error) {
      if (!(error instanceof ErrorProveedorPagos)) throw error;
      request.log.error({ tipo: tipoDeError(error) }, 'no se pudo revisar el cobro en línea');
      throw new ErrorApp(
        502,
        CODIGOS_ERROR.ERROR_INTERNO,
        'Mercado Pago no respondió. Intenta de nuevo en unos minutos.',
      );
    }
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.get(
      '/cobros',
      {
        preHandler: permiso,
        schema: { querystring: esquemaFiltroCobros, response: { 200: esquemaListaCobros } },
      },
      (request) =>
        comoEquipo(request, async (tx, { gimnasioId }) => ({
          cobros: await listarCobros(tx, gimnasioId, request.query.estado, new Date()),
        })),
    );

    app.get(
      '/cobros/total-por-revisar',
      { preHandler: permiso, schema: { response: { 200: esquemaTotalCobrosPorRevisar } } },
      (request) =>
        comoEquipo(request, async (tx, { gimnasioId }) => {
          const total = await tx.cobroEnLinea.count({
            where: { gimnasioId, estado: 'por_revisar' },
          });
          const visible = total > 0 || (await funcionesDelGimnasio(tx)).includes('cobro_en_linea');
          return { total, visible };
        }),
    );

    app.post(
      '/cobros/:id/revisar',
      {
        preHandler: permiso,
        schema: { params: esquemaParamId, response: { 200: esquemaRespuestaCobro } },
      },
      async (request) => {
        const id = request.params.id.toLowerCase();
        const leer = () => comoEquipo(request, (tx) => buscarCobro(tx, id));
        const antes = await leer();
        // Uno por revisar o ya resuelto lo decide una persona: se responde como está.
        if (!ESTADOS_COBRO_CONSULTABLES.includes(antes.estado)) return { cobro: antes };
        await consultarAhora(request, id);
        return { cobro: await leer() };
      },
    );

    app.post(
      '/cobros/:id/resolver',
      {
        preHandler: permiso,
        schema: {
          params: esquemaParamId,
          body: esquemaResolverCobro,
          response: { 200: esquemaRespuestaCobro },
        },
      },
      (request) =>
        comoEquipo(request, async (tx, quien) => ({
          cobro: await resolverCobro(tx, {
            ...quien,
            cobroId: request.params.id,
            nota: request.body.nota,
          }),
        })),
    );

    listo();
  };
}
