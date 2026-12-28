import {
  ACCIONES_AUDITORIA,
  esquemaCambioEstado,
  esquemaCrearGimnasio,
  esquemaDetalleGimnasio,
  esquemaEditarGimnasio,
  esquemaGimnasioEditado,
  esquemaGimnasio,
  esquemaGimnasioCreado,
  esquemaParamId,
  esquemaParamUsuarioDeGimnasio,
  esquemaUsuario,
  type DatosEditarGimnasio,
  type Gimnasio,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  enContexto,
  esViolacionDeUnicidad,
  reintentarBloqueo,
  type ClienteBD,
  type ClienteTx,
  type ContextoBD,
} from '../../lib/db/index.js';
import type { Config } from '../../config/env.js';
import { conflicto, noEncontrado } from '../../lib/errores.js';
import { generarPasswordTemporal, hashearPassword } from '../../lib/password.js';
import { identidadDe, type Identidad } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria, type EventoAuditoria } from '../auditoria/registrar.js';
import { exigirSinCobrosAutomaticosParaCerrar } from '../cobro-automatico/bloqueos.js';
import type { Canales } from '../mensajeria/fabrica.js';
import {
  aUsuario,
  esCuentaEliminada,
  SELECCION_USUARIO,
  SIN_CUENTAS_ELIMINADAS,
} from '../usuarios/mapeo.js';
import { crearEnlaceInvitacion } from '../auth/recuperacion.js';
import { enviarBienvenida } from './bienvenida.js';

/**
 * Gestión de gimnasios: solo el superadmin. Cada operación usa el contexto explícito de
 * superadmin (ver migración gestion_sprint_1b) y, cuando actúa sobre un gimnasio, ese
 * gimnasio como contexto. Todo queda auditado con el gimnasio afectado.
 */
export function contextoSuperadmin(identidad: Identidad, gimnasioId: string | null): ContextoBD {
  return { usuarioId: identidad.usuarioId, gimnasioId, superadmin: true };
}

export function aGimnasio(fila: {
  id: string;
  nombre: string;
  telefono: string;
  rut: string | null;
  activo: boolean;
  diasAviso: number;
  diasGracia: number;
  creadoEn: Date;
  listaRescate: boolean;
  actualizarDatos: boolean;
  carnetSocio: boolean;
}): Gimnasio {
  return { ...fila, creadoEn: fila.creadoEn.toISOString() };
}

function administradorDe(tx: ClienteTx, gimnasioId: string) {
  return tx.usuario.findFirst({
    where: { gimnasioId, rol: 'admin', soporteDeId: null, ...SIN_CUENTAS_ELIMINADAS },
    orderBy: { id: 'asc' },
    select: SELECCION_USUARIO,
  });
}

/**
 * Corrige los datos del administrador. Si cambia el correo, la contraseña se reemplaza y se
 * cierran las sesiones: quien recibió la anterior por error no puede entrar.
 */
async function editarAdministrador(
  tx: ClienteTx,
  gimnasioId: string,
  datos: NonNullable<DatosEditarGimnasio['admin']>,
  passwordHash: string,
) {
  const antes = await administradorDe(tx, gimnasioId);
  if (antes === null) {
    throw conflicto('Este gimnasio no tiene administrador. Crea uno en Usuarios.');
  }
  const cambioElCorreo = antes.email !== datos.email;
  if (cambioElCorreo) {
    // Antes de cambiar la cuenta: se necesita el correo que tenía para quitarlo de la bitácora.
    await tx.$executeRaw`SELECT olvidar_administrador_anterior(${antes.id}::uuid)`;
  }
  const despues = await tx.usuario.update({
    where: { id: antes.id },
    data: {
      ...datos,
      ...(cambioElCorreo
        ? { passwordHash, debeCambiarPassword: true, intentosFallidos: 0, bloqueadoHasta: null }
        : {}),
    },
    select: SELECCION_USUARIO,
  });
  if (cambioElCorreo) {
    await tx.$queryRaw`SELECT revocar_sesiones_de_usuario(${despues.id}::uuid, 'cambio_password'::motivo_revocacion)`;
  }
  return { antes, despues, cambioElCorreo };
}

/** Lo que la bitácora guarda del administrador: qué cuenta es, nunca su correo. */
function rastroDelAdministrador({
  antes,
  despues,
  cambioElCorreo,
}: Awaited<ReturnType<typeof editarAdministrador>>): NonNullable<EventoAuditoria['datos']> {
  return cambioElCorreo
    ? { adminId: despues.id, cambioElCorreo }
    : { adminId: despues.id, adminNombre: { antes: antes.nombre, despues: despues.nombre } };
}

/** Corrige los datos del gimnasio y, si vienen, los de su administrador. */
function editarGimnasio(
  prisma: ClienteBD,
  identidad: Identidad,
  id: string,
  cambios: DatosEditarGimnasio,
  passwordHash: string,
) {
  return enContexto(prisma, contextoSuperadmin(identidad, id), async (tx) => {
    const antes = await tx.gimnasio.findUnique({ where: { id } });
    if (antes === null) throw noEncontrado('No encontramos ese gimnasio.');
    const { admin: datosAdmin, ...datosGimnasio } = cambios;
    // El gimnasio va primero: queda bloqueado y nadie elimina los datos del administrador a la vez.
    const gimnasio = await tx.gimnasio.update({ where: { id }, data: datosGimnasio });
    const edicion =
      datosAdmin === undefined ? null : await editarAdministrador(tx, id, datosAdmin, passwordHash);
    const admin = edicion === null ? await administradorDe(tx, id) : edicion.despues;
    await registrarAuditoria(tx, {
      gimnasioId: id,
      usuarioId: identidad.usuarioId,
      accion: ACCIONES_AUDITORIA.GIMNASIO_EDITAR,
      entidad: 'gimnasio',
      entidadId: id,
      datos: {
        nombre: { antes: antes.nombre, despues: gimnasio.nombre },
        telefono: { antes: antes.telefono, despues: gimnasio.telefono },
        rut: { antes: antes.rut, despues: gimnasio.rut },
        ...(edicion === null ? {} : rastroDelAdministrador(edicion)),
        ...(cambios.listaRescate === undefined
          ? {}
          : { listaRescate: { antes: antes.listaRescate, despues: gimnasio.listaRescate } }),
        ...(cambios.actualizarDatos === undefined
          ? {}
          : {
              actualizarDatos: {
                antes: antes.actualizarDatos,
                despues: gimnasio.actualizarDatos,
              },
            }),
        ...(cambios.carnetSocio === undefined
          ? {}
          : { carnetSocio: { antes: antes.carnetSocio, despues: gimnasio.carnetSocio } }),
      },
    });
    return {
      gimnasio: aGimnasio(gimnasio),
      admin: admin && aUsuario(admin),
      cambioElCorreo: edicion?.cambioElCorreo ?? false,
    };
  });
}

/**
 * Al cerrar el acceso de un gimnasio cancelado, los 2 años para borrar sus cuentas parten de
 * nuevo: pudo estar abierto y en uso todo ese tiempo. Se llama antes de tocar el gimnasio, para
 * bloquear en el mismo orden que la purga.
 */
async function reiniciarPlazoDeCuentas(tx: ClienteTx, gimnasioId: string) {
  const antes = await tx.suscripcion.findUnique({
    where: { gimnasioId },
    select: { canceladaEn: true },
  });
  if (!antes?.canceladaEn) return null;
  const despues = new Date();
  // Si la reactivan a la vez, ya no está cancelada y no hay plazo que mover.
  const { count } = await tx.suscripcion.updateMany({
    where: { gimnasioId, canceladaEn: { not: null } },
    data: { canceladaEn: despues },
  });
  if (count === 0) return null;
  return { antes: antes.canceladaEn.toISOString(), despues: despues.toISOString() };
}

export function rutasGimnasios(prisma: ClienteBD, canales: Canales, config: Config) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const soloSuperadmin = requierePermiso('gimnasios.gestionar');

    app.get(
      '/',
      {
        preHandler: soloSuperadmin,
        schema: { response: { 200: z.object({ gimnasios: z.array(esquemaGimnasio) }) } },
      },
      async (request) => {
        const gimnasios = await enContexto(
          prisma,
          contextoSuperadmin(identidadDe(request), null),
          (tx) => tx.gimnasio.findMany({ orderBy: { nombre: 'asc' } }),
        );
        return { gimnasios: gimnasios.map(aGimnasio) };
      },
    );

    app.post(
      '/',
      {
        preHandler: soloSuperadmin,
        schema: { body: esquemaCrearGimnasio, response: { 201: esquemaGimnasioCreado } },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const datos = request.body;
        const passwordTemporal = generarPasswordTemporal();
        const passwordHash = await hashearPassword(passwordTemporal);
        // El id se reserva antes para poder fijar el gimnasio nuevo como contexto.
        const [reserva] = await prisma.$queryRaw<{ id: string }[]>`SELECT uuidv7()::text AS id`;
        if (!reserva) throw new Error('No se pudo reservar el id del gimnasio.');

        try {
          const creado = await enContexto(
            prisma,
            contextoSuperadmin(identidad, reserva.id),
            async (tx) => {
              const gimnasio = await tx.gimnasio.create({
                data: {
                  id: reserva.id,
                  nombre: datos.nombre,
                  telefono: datos.telefono,
                  rut: datos.rut,
                },
              });
              const admin = await tx.usuario.create({
                data: {
                  gimnasioId: gimnasio.id,
                  rol: 'admin',
                  nombre: datos.admin.nombre,
                  email: datos.admin.email,
                  passwordHash,
                  debeCambiarPassword: true,
                },
                select: SELECCION_USUARIO,
              });
              await registrarAuditoria(tx, {
                gimnasioId: gimnasio.id,
                usuarioId: identidad.usuarioId,
                accion: ACCIONES_AUDITORIA.GIMNASIO_CREAR,
                entidad: 'gimnasio',
                entidadId: gimnasio.id,
                datos: { nombre: gimnasio.nombre, adminId: admin.id },
              });
              return { gimnasio: aGimnasio(gimnasio), admin: aUsuario(admin) };
            },
          );
          // Después de confirmar: si el correo falla, el gimnasio ya existe y la contraseña
          // se muestra igual al superadmin.
          const correo = await enviarBienvenida(canales, config, {
            usuarioId: creado.admin.id,
            nombre: creado.admin.nombre,
            email: creado.admin.email,
            gimnasio: creado.gimnasio.nombre,
            crearEnlace: () => crearEnlaceInvitacion(prisma, config.APP_URL, creado.admin.email),
          });
          return await reply.status(201).send({ ...creado, passwordTemporal, correo });
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto('Ya existe un usuario con ese correo.');
          throw error;
        }
      },
    );

    app.get(
      '/:id',
      {
        preHandler: soloSuperadmin,
        schema: { params: esquemaParamId, response: { 200: esquemaDetalleGimnasio } },
      },
      async (request) => {
        const { id } = request.params;
        return enContexto(prisma, contextoSuperadmin(identidadDe(request), id), async (tx) => {
          const gimnasio = await tx.gimnasio.findUnique({ where: { id } });
          if (gimnasio === null) throw noEncontrado('No encontramos ese gimnasio.');
          const admin = await administradorDe(tx, id);
          return { gimnasio: aGimnasio(gimnasio), admin: admin && aUsuario(admin) };
        });
      },
    );

    app.patch(
      '/:id',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamId,
          body: esquemaEditarGimnasio,
          response: { 200: esquemaGimnasioEditado },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        const cambios = request.body;
        // Se prepara antes: calcular el hash dentro de la transacción la alargaría.
        const nueva = generarPasswordTemporal();
        const nuevaHash = await hashearPassword(nueva);
        let editado;
        try {
          editado = await editarGimnasio(prisma, identidad, id, cambios, nuevaHash);
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto('Ya existe un usuario con ese correo.');
          throw error;
        }
        const { gimnasio, admin, cambioElCorreo } = editado;
        if (!cambioElCorreo || admin === null)
          return { gimnasio, admin, passwordTemporal: null, correo: null };
        const correo = await enviarBienvenida(canales, config, {
          usuarioId: admin.id,
          nombre: admin.nombre,
          email: admin.email,
          gimnasio: gimnasio.nombre,
          crearEnlace: () => crearEnlaceInvitacion(prisma, config.APP_URL, admin.email),
          envio: String(Date.now()),
        });
        return { gimnasio, admin, passwordTemporal: nueva, correo };
      },
    );

    app.patch(
      '/:id/estado',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamId,
          body: esquemaCambioEstado,
          response: { 200: z.object({ gimnasio: esquemaGimnasio }) },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        const gimnasio = await reintentarBloqueo(() =>
          enContexto(prisma, contextoSuperadmin(identidad, id), async (tx) => {
            const actual = await tx.gimnasio.findUnique({ where: { id } });
            if (actual === null) throw noEncontrado('No encontramos ese gimnasio.');
            // Desactivarlo deja sin registrar los cargos de sus socios (ver `bloqueos.ts`).
            const seCierra = !request.body.activo && actual.activo;
            if (seCierra) await exigirSinCobrosAutomaticosParaCerrar(tx);
            const canceladaEn = seCierra ? await reiniciarPlazoDeCuentas(tx, id) : null;
            const actualizado = await tx.gimnasio.update({
              where: { id },
              data: { activo: request.body.activo },
            });
            if (!request.body.activo) {
              await tx.$queryRaw`SELECT revocar_sesiones_del_gimnasio('desactivacion'::motivo_revocacion)`;
            }
            await registrarAuditoria(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.GIMNASIO_CAMBIAR_ESTADO,
              entidad: 'gimnasio',
              entidadId: id,
              datos: {
                activo: { antes: actual.activo, despues: actualizado.activo },
                ...(canceladaEn === null ? {} : { canceladaEn }),
              },
            });
            return actualizado;
          }),
        );
        return { gimnasio: aGimnasio(gimnasio) };
      },
    );

    app.delete(
      '/:id',
      { preHandler: soloSuperadmin, schema: { params: esquemaParamId } },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        await reintentarBloqueo(() =>
          enContexto(prisma, contextoSuperadmin(identidad, id), async (tx) => {
            const actual = await tx.gimnasio.findUnique({ where: { id } });
            const [fila] = await tx.$queryRaw<{ resultado: string }[]>`
              SELECT eliminar_gimnasio_vacio() AS resultado`;
            if (actual === null || fila?.resultado === 'no_existe') {
              throw noEncontrado('No encontramos ese gimnasio.');
            }
            if (fila?.resultado === 'con_pagos') {
              throw conflicto(
                'Este gimnasio tiene pagos o cobros registrados con la plataforma, así que no se puede eliminar: sus pagos quedan registrados. Puedes cancelar o suspender su suscripción.',
              );
            }
            if (fila?.resultado !== 'eliminado') {
              throw conflicto(
                'Este gimnasio tiene socios, así que no se puede eliminar. Puedes desactivarlo.',
              );
            }
            await registrarAuditoria(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.GIMNASIO_ELIMINAR,
              entidad: 'gimnasio',
              entidadId: id,
              datos: { nombre: actual.nombre },
            });
          }),
        );
        return reply.status(204).send();
      },
    );

    app.get(
      '/:id/usuarios',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamId,
          response: { 200: z.object({ usuarios: z.array(esquemaUsuario) }) },
        },
      },
      async (request) => {
        const { id } = request.params;
        return enContexto(prisma, contextoSuperadmin(identidadDe(request), id), async (tx) => {
          if ((await tx.gimnasio.findUnique({ where: { id } })) === null) {
            throw noEncontrado('No encontramos ese gimnasio.');
          }
          const usuarios = await tx.usuario.findMany({
            where: { gimnasioId: id, soporteDeId: null },
            select: SELECCION_USUARIO,
            orderBy: [{ rol: 'asc' }, { nombre: 'asc' }],
          });
          return { usuarios: usuarios.map(aUsuario) };
        });
      },
    );

    // Solo un usuario staff o entrenador que no ha hecho nada (ni un pago, ni un ingreso, ni nada que lo
    // nombre como autor). La base lo decide: ver eliminar_usuario_sin_actividad().
    app.delete(
      '/:id/usuarios/:usuarioId',
      { preHandler: soloSuperadmin, schema: { params: esquemaParamUsuarioDeGimnasio } },
      async (request, reply) => {
        const { id, usuarioId } = request.params;
        const identidad = identidadDe(request);
        await enContexto(prisma, contextoSuperadmin(identidad, id), async (tx) => {
          // Bloquea la fila: si a la vez le están eliminando los datos, se espera y se ve.
          await tx.$queryRaw`SELECT 1 FROM usuarios WHERE id = ${usuarioId}::uuid FOR UPDATE`;
          const actual = await tx.usuario.findFirst({
            where: { id: usuarioId, gimnasioId: id },
            select: { id: true, nombre: true, email: true },
          });
          // Conserva el nombre porque hizo algo: borrarla dejaría esos registros sin autor.
          if (actual !== null && esCuentaEliminada(actual)) {
            throw conflicto('Los datos de esta cuenta ya se eliminaron.');
          }
          const [fila] = await tx.$queryRaw<{ resultado: string }[]>`
            SELECT eliminar_usuario_sin_actividad(${usuarioId}::uuid) AS resultado`;
          if (actual === null || fila?.resultado === 'no_existe') {
            throw noEncontrado('No encontramos ese usuario.');
          }
          if (fila?.resultado === 'no_es_staff') {
            throw conflicto(
              'Solo se pueden eliminar usuarios staff y entrenadores, no administradores.',
            );
          }
          if (fila?.resultado === 'con_actividad') {
            throw conflicto(
              'Este usuario ya registró actividad (pagos, ingresos u otros), así que no se puede eliminar: sus registros quedarían sin autor. Puedes desactivarlo.',
            );
          }
          if (fila?.resultado !== 'eliminado') throw new Error('Resultado inesperado al eliminar.');
          await registrarAuditoria(tx, {
            gimnasioId: id,
            usuarioId: identidad.usuarioId,
            accion: ACCIONES_AUDITORIA.USUARIO_ELIMINAR,
            entidad: 'usuario',
            entidadId: usuarioId,
            datos: { nombre: actual.nombre },
          });
        });
        return reply.status(204).send();
      },
    );

    listo();
  };
}
