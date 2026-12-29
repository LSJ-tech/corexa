import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  esquemaLogo,
  esquemaLogoEntrada,
  MAXIMO_ICONO,
  MENSAJE_IMAGEN_NO_USABLE,
  type Logo,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { ErrorApp, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { limpiarPng } from './png.js';

/** Las dos imágenes en base64 pasan el límite general del cuerpo (ver app.ts). */
const LIMITE_CUERPO = 1.5 * 1024 * 1024;

/** Cada guardado reescribe casi 1 MB en una base que comparten todos los gimnasios. */
const LIMITE_SUBIR = { max: 60, timeWindow: '15 minutes' } as const;

const comoRespuesta = (icono192: Uint8Array | null | undefined): Logo => ({
  logo: icono192 ? `data:image/png;base64,${Buffer.from(icono192).toString('base64')}` : null,
});

/** La imagen limpia; si no sirve, un error que no la repite. */
function imagenLimpia(base64: string, lado: keyof typeof MAXIMO_ICONO) {
  const limpia = limpiarPng(Buffer.from(base64, 'base64'), lado);
  if (limpia === null || limpia.length > MAXIMO_ICONO[lado]) {
    throw new ErrorApp(400, CODIGOS_ERROR.VALIDACION, MENSAJE_IMAGEN_NO_USABLE);
  }
  return limpia;
}

/**
 * El logo del gimnasio de la sesión, para el ícono de Mi carnet. La imagen no va en la auditoría
 * ni en los registros.
 */
export function rutasLogo(prisma: ClienteBD, config: Config) {
  /** Corre la operación en el contexto del gimnasio de la sesión, con cómo anotar el cambio. */
  function enGimnasio<T>(
    request: FastifyRequest,
    operacion: (
      tx: ClienteTx,
      gimnasioId: string,
      anotar: (logo: 'subido' | 'quitado') => Promise<void>,
    ) => Promise<T>,
  ): Promise<T> {
    const identidad = identidadDe(request);
    const { gimnasioId, usuarioId } = identidad;
    if (gimnasioId === null) throw prohibido();
    return enContexto(prisma, contextoDe(identidad), (tx) =>
      operacion(tx, gimnasioId, async (logo) => {
        await registrarAuditoria(tx, {
          gimnasioId,
          usuarioId,
          accion: ACCIONES_AUDITORIA.CONFIGURACION_LOGO,
          entidad: 'gimnasio',
          entidadId: gimnasioId,
          datos: { logo },
        });
      }),
    );
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const preHandler = requierePermiso('configuracion.gestionar');
    const response = { 200: esquemaLogo };

    app.get('/', { preHandler, schema: { response } }, (request) =>
      enGimnasio(request, async (tx, gimnasioId) => {
        const fila = await tx.logoGimnasio.findUnique({
          where: { gimnasioId },
          select: { icono192: true },
        });
        return comoRespuesta(fila?.icono192);
      }),
    );

    app.put(
      '/',
      {
        preHandler,
        bodyLimit: LIMITE_CUERPO,
        config: {
          rateLimit: { ...LIMITE_SUBIR, max: LIMITE_SUBIR.max * config.FACTOR_LIMITES_AUTH },
        },
        schema: { body: esquemaLogoEntrada, response },
      },
      (request) => {
        const icono192 = imagenLimpia(request.body.icono192, 192);
        const icono512 = imagenLimpia(request.body.icono512, 512);
        return enGimnasio(request, async (tx, gimnasioId, anotar) => {
          const datos = { icono192, icono512, actualizadoEn: new Date() };
          // Por la llave primaria: si otra persona guarda a la vez, queda el último y no falla.
          await tx.logoGimnasio.upsert({
            where: { gimnasioId },
            create: { gimnasioId, ...datos },
            update: datos,
            select: { gimnasioId: true },
          });
          await anotar('subido');
          return comoRespuesta(icono192);
        });
      },
    );

    app.delete('/', { preHandler, schema: { response } }, (request) =>
      enGimnasio(request, async (tx, gimnasioId, anotar) => {
        const { count } = await tx.logoGimnasio.updateMany({
          where: { gimnasioId, icono192: { not: null } },
          data: { icono192: null, icono512: null, actualizadoEn: new Date() },
        });
        if (count > 0) await anotar('quitado');
        return comoRespuesta(null);
      }),
    );

    listo();
  };
}
