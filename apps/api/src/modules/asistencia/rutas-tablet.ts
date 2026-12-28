import {
  codigoDeQr,
  dateAFecha,
  esquemaEstadoTablet,
  esquemaLecturaQr,
  esquemaRespuestaTablet,
} from '@corexa/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ContextoBD } from '../../lib/db/index.js';
import { buscarDispositivoPorHash } from '../../lib/db/sin-contexto.js';
import { noAutenticado } from '../../lib/errores.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { hashDeToken, verificarOrigen } from '../auth/sesion-http.js';
import { nombreCookieTablet, opcionesCookieTablet } from './cookie.js';
import { mensajeDeIngreso, NO_HABILITADO, NO_REGISTRADO } from './mensajes.js';
import { bloqueaIngreso, IngresoNoHabilitado, registrarIngreso } from './servicio.js';

/** Por IP: en la práctica, una tablet por gimnasio. */
const LIMITE_TABLET = { max: 60, timeWindow: '1 minute' } as const;
const TABLET_DESACTIVADA =
  'Esta tablet fue desactivada. Pide al administrador que la active de nuevo.';

/**
 * Rutas de la tablet de entrada. No usan la sesión del panel: se identifican con la
 * cookie del dispositivo y exigen un Origin permitido. Solo registran ingresos.
 */
export function rutasTablet(prisma: ClienteBD, config: Config) {
  const nombre = nombreCookieTablet(config);

  /** El dispositivo vigente de la cookie; la renueva para que no expire mientras se usa. */
  async function dispositivoDe(request: FastifyRequest, reply: FastifyReply) {
    verificarOrigen(request, config);
    const token = request.cookies[nombre];
    const dispositivo =
      token === undefined || token === ''
        ? null
        : await buscarDispositivoPorHash(prisma, hashDeToken(token));
    if (token === undefined || dispositivo === null) throw noAutenticado(TABLET_DESACTIVADA);
    void reply.setCookie(nombre, token, opcionesCookieTablet(config));
    const contexto: ContextoBD = {
      gimnasioId: dispositivo.gimnasioId,
      usuarioId: dispositivo.creadoPorId,
    };
    return { ...dispositivo, contexto };
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const configuracion = { publica: true, rateLimit: LIMITE_TABLET };

    app.get(
      '/estado',
      { config: configuracion, schema: { response: { 200: esquemaEstadoTablet } } },
      async (request, reply) => {
        const dispositivo = await dispositivoDe(request, reply);
        const gimnasio = await enContexto(prisma, dispositivo.contexto, (tx) =>
          tx.gimnasio.findUniqueOrThrow({
            where: { id: dispositivo.gimnasioId },
            select: { nombre: true },
          }),
        );
        return { gimnasio: gimnasio.nombre };
      },
    );

    app.post(
      '/ingresos',
      {
        config: configuracion,
        schema: { body: esquemaLecturaQr, response: { 200: esquemaRespuestaTablet } },
      },
      async (request, reply) => {
        const dispositivo = await dispositivoDe(request, reply);
        const codigo = codigoDeQr(request.body.codigo);
        if (codigo === null) return NO_REGISTRADO;

        return enContexto(prisma, dispositivo.contexto, async (tx) => {
          const ahora = new Date();
          await tx.dispositivoAsistencia.update({
            where: { id: dispositivo.id },
            data: { ultimoUsoEn: ahora },
          });
          // RLS: el código de un socio de otro gimnasio no existe aquí.
          const socio = await tx.socio.findUnique({
            where: { codigoAcceso: codigo },
            select: {
              id: true,
              nombre: true,
              activo: true,
              membresias: {
                where: { estado: { not: 'terminada' } },
                select: { vencimiento: true },
                take: 1,
              },
            },
          });
          if (socio === null) return NO_REGISTRADO;
          const bloquear = await bloqueaIngreso(tx, dispositivo.gimnasioId);
          // Con el bloqueo encendido, un socio inactivo no está habilitado: lo decide el bloqueo.
          if (!bloquear && !socio.activo) return NO_REGISTRADO;

          try {
            const { asistencia, repetido } = await registrarIngreso(tx, {
              gimnasioId: dispositivo.gimnasioId,
              socioId: socio.id,
              origen: 'tablet',
              dispositivoId: dispositivo.id,
              bloquear,
              ahora,
            });
            const [membresia] = socio.membresias;
            return mensajeDeIngreso({
              nombre: socio.nombre,
              estadoCobranza: asistencia.estadoCobranza,
              vencimiento: membresia === undefined ? null : dateAFecha(membresia.vencimiento),
              repetido,
            });
          } catch (error) {
            // Dentro de la transacción: si saliera de ella, se perdería el "último uso".
            if (error instanceof IngresoNoHabilitado) return NO_HABILITADO;
            throw error;
          }
        });
      },
    );

    listo();
  };
}
