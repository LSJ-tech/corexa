import { tienePermiso, type Permiso } from '@corexa/shared';
import type { FastifyReply, FastifyRequest, HookHandlerDoneFunction } from 'fastify';
import { prohibido } from '../lib/errores.js';

/**
 * preHandler que exige un permiso de la tabla de CLAUDE.md, sección 7
 * (packages/shared/src/permisos.ts). Uso: `{ preHandler: requierePermiso('planes.gestionar') }`.
 */
export function requierePermiso(permiso: Permiso) {
  return (request: FastifyRequest, _reply: FastifyReply, listo: HookHandlerDoneFunction): void => {
    const identidad = request.identidad;
    if (identidad === null || !tienePermiso(identidad.rol, permiso)) {
      listo(prohibido());
      return;
    }
    listo();
  };
}
