import {
  ACCIONES_AUDITORIA,
  esquemaConfiguracion,
  esquemaConfiguracionEntrada,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { noEncontrado, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { cambios, registrarAuditoria } from '../auditoria/registrar.js';

const MENSAJE_SIN_GIMNASIO = 'No encontramos el gimnasio.';

/**
 * Días de aviso y de gracia del gimnasio de la sesión. Solo admin. Se guardan con la
 * función guardar_configuracion: la aplicación no tiene permiso para actualizar esas
 * columnas y el admin no puede cambiar ningún otro dato del gimnasio.
 */
export function rutasConfiguracion(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const preHandler = requierePermiso('configuracion.gestionar');
    const response = { 200: z.object({ configuracion: esquemaConfiguracion }) };

    app.get('/', { preHandler, schema: { response } }, async (request) => {
      const identidad = identidadDe(request);
      const gimnasioId = identidad.gimnasioId;
      if (gimnasioId === null) throw prohibido();
      const configuracion = await enContexto(prisma, contextoDe(identidad), (tx) =>
        tx.gimnasio.findUnique({
          where: { id: gimnasioId },
          select: { diasAviso: true, diasGracia: true, bloquearIngresoConDeuda: true },
        }),
      );
      if (configuracion === null) throw noEncontrado(MENSAJE_SIN_GIMNASIO);
      return { configuracion };
    });

    app.patch(
      '/',
      { preHandler, schema: { body: esquemaConfiguracionEntrada, response } },
      async (request) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        const nueva = request.body;

        const configuracion = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          const filas = await tx.$queryRaw<{ diasAviso: number; diasGracia: number }[]>`
            SELECT dias_aviso_antes AS "diasAviso", dias_gracia_antes AS "diasGracia"
            FROM guardar_configuracion(${nueva.diasAviso}::integer, ${nueva.diasGracia}::integer)`;
          const anterior = filas[0];
          if (anterior === undefined) throw noEncontrado(MENSAJE_SIN_GIMNASIO);

          // Sin el interruptor en la solicitud, el bloqueo queda como estaba.
          let bloquear = (
            await tx.gimnasio.findUniqueOrThrow({
              where: { id: gimnasioId },
              select: { bloquearIngresoConDeuda: true },
            })
          ).bloquearIngresoConDeuda;
          const bloqueoAnterior = bloquear;
          if (nueva.bloquearIngresoConDeuda !== undefined) {
            const [previo] = await tx.$queryRaw<{ bloquearAntes: boolean }[]>`
              SELECT bloquear_antes AS "bloquearAntes"
              FROM guardar_bloqueo_ingreso(${nueva.bloquearIngresoConDeuda}::boolean)`;
            if (previo === undefined) throw noEncontrado(MENSAJE_SIN_GIMNASIO);
            bloquear = nueva.bloquearIngresoConDeuda;
          }

          await registrarAuditoria(tx, {
            gimnasioId,
            usuarioId: identidad.usuarioId,
            accion: ACCIONES_AUDITORIA.CONFIGURACION_EDITAR,
            entidad: 'gimnasio',
            entidadId: gimnasioId,
            datos: cambios(
              { ...anterior, bloquearIngresoConDeuda: bloqueoAnterior },
              { ...nueva, bloquearIngresoConDeuda: bloquear },
            ),
          });
          return {
            diasAviso: nueva.diasAviso,
            diasGracia: nueva.diasGracia,
            bloquearIngresoConDeuda: bloquear,
          };
        });
        return { configuracion };
      },
    );

    listo();
  };
}
