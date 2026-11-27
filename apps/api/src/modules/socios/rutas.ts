import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  esquemaCrearSocio,
  esquemaEditarSocio,
  esquemaFiltrosSocios,
  esquemaListaSocios,
  esquemaParamId,
  esquemaResumenDashboard,
  esquemaSocioDetalle,
  fechaADate,
  sumarDias,
  type SocioDetalle,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  enContexto,
  esViolacionDeUnicidad,
  type ClienteBD,
  type ClienteTx,
} from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, noEncontrado, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { cambios, registrarAuditoria } from '../auditoria/registrar.js';
import { contarPorEstado, listarSocios, resumenDeSocio } from './consultas.js';

const MENSAJE_RUT_REPETIDO = 'Ya existe un socio con ese RUT en este gimnasio.';

async function detalleDeSocio(tx: ClienteTx, id: string): Promise<SocioDetalle | null> {
  const [socio, resumen] = await Promise.all([
    tx.socio.findUnique({
      where: { id },
      include: {
        membresias: { where: { estado: { not: 'terminada' } }, include: { plan: true }, take: 1 },
      },
    }),
    resumenDeSocio(tx, id),
  ]);
  if (socio === null || resumen === null) return null;
  const membresia = socio.membresias[0];
  return {
    ...resumen,
    fechaNacimiento: socio.fechaNacimiento === null ? null : dateAFecha(socio.fechaNacimiento),
    aceptaWhatsapp: socio.aceptaWhatsapp,
    aceptaWhatsappEn: socio.aceptaWhatsappEn?.toISOString() ?? null,
    aceptaCorreo: socio.aceptaCorreo,
    aceptaCorreoEn: socio.aceptaCorreoEn?.toISOString() ?? null,
    membresia:
      membresia === undefined
        ? null
        : {
            id: membresia.id,
            inicio: dateAFecha(membresia.inicio),
            vencimiento: dateAFecha(membresia.vencimiento),
            estado: membresia.estado,
            plan: {
              id: membresia.plan.id,
              nombre: membresia.plan.nombre,
              precio: membresia.plan.precio,
            },
          },
  };
}

async function detalleExistente(tx: ClienteTx, id: string): Promise<SocioDetalle> {
  const socio = await detalleDeSocio(tx, id);
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
  return socio;
}

/** Fecha del consentimiento: se conserva si sigue vigente, se fija si es nuevo y se borra si se retira. */
function fechaConsentimiento(
  acepta: boolean,
  antes: { acepta: boolean; en: Date | null },
): Date | null {
  if (!acepta) return null;
  return antes.acepta && antes.en !== null ? antes.en : new Date();
}

/**
 * Socios del gimnasio: crear (con su membresía inicial), listar con búsqueda y filtros,
 * ver el detalle y editar. Admin y staff. Un socio nunca se borra: se desactiva.
 */
export function rutasSocios(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const permiso = requierePermiso('socios.gestionar');
    const respuestaDetalle = z.object({ socio: esquemaSocioDetalle });

    app.get(
      '/',
      {
        preHandler: permiso,
        schema: { querystring: esquemaFiltrosSocios, response: { 200: esquemaListaSocios } },
      },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          listarSocios(tx, request.query),
        ),
    );

    app.get(
      '/:id',
      {
        preHandler: permiso,
        schema: { params: esquemaParamId, response: { 200: respuestaDetalle } },
      },
      async (request) => {
        const socio = await enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          detalleDeSocio(tx, request.params.id),
        );
        if (socio === null) throw noEncontrado('No encontramos ese socio.');
        return { socio };
      },
    );

    app.post(
      '/',
      {
        preHandler: permiso,
        schema: { body: esquemaCrearSocio, response: { 201: respuestaDetalle } },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        const { membresia, ...datos } = request.body;
        const ahora = new Date();

        try {
          const socio = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            const plan = await tx.plan.findUnique({ where: { id: membresia.planId } });
            if (plan === null || !plan.activo) {
              throw errorDeValidacion([
                { campo: 'membresia.planId', mensaje: 'Elige un plan activo.' },
              ]);
            }
            const creado = await tx.socio.create({
              data: {
                ...datos,
                gimnasioId,
                fechaNacimiento:
                  datos.fechaNacimiento === null ? null : fechaADate(datos.fechaNacimiento),
                aceptaWhatsappEn: datos.aceptaWhatsapp ? ahora : null,
                aceptaCorreoEn: datos.aceptaCorreo ? ahora : null,
              },
            });
            const vencimiento = sumarDias(membresia.inicio, plan.duracionDias);
            const nueva = await tx.membresia.create({
              data: {
                gimnasioId,
                socioId: creado.id,
                planId: plan.id,
                creadoPorId: identidad.usuarioId,
                inicio: fechaADate(membresia.inicio),
                vencimiento: fechaADate(vencimiento),
              },
            });
            await registrarAuditoria(tx, {
              gimnasioId,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.SOCIO_CREAR,
              entidad: 'socio',
              entidadId: creado.id,
              datos: { rut: creado.rut, nombre: `${creado.nombre} ${creado.apellido}` },
            });
            await registrarAuditoria(tx, {
              gimnasioId,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.MEMBRESIA_CREAR,
              entidad: 'membresia',
              entidadId: nueva.id,
              datos: { socioId: creado.id, planId: plan.id, inicio: membresia.inicio, vencimiento },
            });
            return detalleExistente(tx, creado.id);
          });
          return await reply.status(201).send({ socio });
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_RUT_REPETIDO);
          throw error;
        }
      },
    );

    app.put(
      '/:id',
      {
        preHandler: permiso,
        schema: {
          params: esquemaParamId,
          body: esquemaEditarSocio,
          response: { 200: respuestaDetalle },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        const datos = request.body;
        try {
          const socio = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            const actual = await tx.socio.findUnique({ where: { id } });
            if (actual === null) throw noEncontrado('No encontramos ese socio.');
            const nuevos = {
              ...datos,
              fechaNacimiento:
                datos.fechaNacimiento === null ? null : fechaADate(datos.fechaNacimiento),
              aceptaWhatsappEn: fechaConsentimiento(datos.aceptaWhatsapp, {
                acepta: actual.aceptaWhatsapp,
                en: actual.aceptaWhatsappEn,
              }),
              aceptaCorreoEn: fechaConsentimiento(datos.aceptaCorreo, {
                acepta: actual.aceptaCorreo,
                en: actual.aceptaCorreoEn,
              }),
            };
            await tx.socio.update({ where: { id }, data: nuevos });
            await registrarAuditoria(tx, {
              gimnasioId: identidad.gimnasioId,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.SOCIO_EDITAR,
              entidad: 'socio',
              entidadId: id,
              datos: cambios(actual, nuevos),
            });
            return detalleExistente(tx, id);
          });
          return { socio };
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_RUT_REPETIDO);
          throw error;
        }
      },
    );

    listo();
  };
}

/** Dashboard: socios activos por estado de cobranza, calculado desde datos reales. */
export function rutasDashboard(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    app.get(
      '/',
      {
        preHandler: requierePermiso('socios.gestionar'),
        schema: { response: { 200: esquemaResumenDashboard } },
      },
      async (request) => enContexto(prisma, contextoDe(identidadDe(request)), contarPorEstado),
    );
    listo();
  };
}
