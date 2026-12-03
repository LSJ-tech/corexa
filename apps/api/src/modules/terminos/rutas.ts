import {
  ACCIONES_AUDITORIA,
  esquemaAceptarTerminos,
  esquemaTerminos,
  VERSION_TERMINOS,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { enContexto, esViolacionDeUnicidad, type ClienteBD } from '../../lib/db/index.js';
import { conflicto, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { estadoDeTerminos } from './estado.js';

/**
 * Términos de uso y acuerdo de tratamiento de datos. El gimnasio es el responsable de los datos
 * de sus socios y COREXA los trata por su encargo: el administrador acepta ese contrato una vez
 * por versión. El soporte del superadmin no puede aceptar en nombre del gimnasio.
 */
export function rutasTerminos(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const soloAdmin = requierePermiso('terminos.aceptar');

    app.get(
      '/',
      { preHandler: soloAdmin, schema: { response: { 200: esquemaTerminos } } },
      async (request) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        const estado = await enContexto(prisma, contextoDe(identidad), (tx) =>
          estadoDeTerminos(tx, gimnasioId),
        );
        return {
          version: VERSION_TERMINOS,
          proveedor: estado.proveedor,
          aceptadoEn: estado.aceptadoEn?.toISOString() ?? null,
        };
      },
    );

    app.post(
      '/aceptar',
      { preHandler: soloAdmin, schema: { body: esquemaAceptarTerminos } },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        if (request.body.version !== VERSION_TERMINOS) {
          throw conflicto(
            'Los términos cambiaron. Vuelve a abrir la página para leer la versión vigente.',
          );
        }
        try {
          await enContexto(prisma, contextoDe(identidad), async (tx) => {
            const usuario = await tx.usuario.findUniqueOrThrow({
              where: { id: identidad.usuarioId },
              select: { soporteDeId: true },
            });
            if (usuario.soporteDeId !== null) {
              throw prohibido('El soporte no puede aceptar los términos en nombre del gimnasio.');
            }
            const estado = await estadoDeTerminos(tx, gimnasioId);
            if (estado.proveedor === null) {
              throw conflicto(
                'Aún no están los datos de quien presta el servicio. Intenta más tarde.',
              );
            }
            // Idempotente: si ya los aceptó, no se registra otra vez.
            if (estado.aceptadoEn !== null) return;
            await tx.aceptacionTerminos.create({
              data: { gimnasioId, version: VERSION_TERMINOS, aceptadoPorId: identidad.usuarioId },
            });
            await registrarAuditoria(tx, {
              gimnasioId,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.TERMINOS_ACEPTAR,
              entidad: 'gimnasio',
              entidadId: gimnasioId,
              datos: { version: VERSION_TERMINOS },
            });
          });
        } catch (error) {
          // Dos clics a la vez: el índice único deja pasar uno y el otro ya está aceptado.
          if (!esViolacionDeUnicidad(error)) throw error;
        }
        return reply.status(204).send();
      },
    );

    listo();
  };
}
