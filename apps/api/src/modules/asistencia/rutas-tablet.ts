import {
  codigoDeQr,
  dateAFecha,
  esquemaActivarTablet,
  esquemaEstadoTablet,
  esquemaLecturaQr,
  esquemaRespuestaTablet,
  normalizarCodigoActivacion,
} from '@corexa/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx, type ContextoBD } from '../../lib/db/index.js';
import { buscarActivacionPorHash, buscarDispositivoPorHash } from '../../lib/db/sin-contexto.js';
import { codigoTabletInvalido, noAutenticado } from '../../lib/errores.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { generarRefreshToken, hashDeToken, verificarOrigen } from '../auth/sesion-http.js';
import { crearDispositivo } from './activacion.js';
import { nombreCookieTablet, opcionesCookieTablet } from './cookie.js';
import { mensajeDeIngreso, NO_HABILITADO, NO_REGISTRADO } from './mensajes.js';
import { bloqueaIngreso, IngresoNoHabilitado, registrarIngreso } from './servicio.js';

/** Por IP: en la práctica, una tablet por gimnasio. */
const LIMITE_TABLET = { max: 60, timeWindow: '1 minute' } as const;
/** Probar códigos es lo único que puede hacer alguien sin identificarse: pocos intentos. */
const LIMITE_ACTIVAR = { max: 10, timeWindow: '15 minutes' } as const;
const TABLET_DESACTIVADA =
  'Esta tablet fue desactivada. Pide al administrador que la active de nuevo.';

async function nombreDelGimnasio(tx: ClienteTx, id: string): Promise<string> {
  const gimnasio = await tx.gimnasio.findUniqueOrThrow({
    where: { id },
    select: { nombre: true },
  });
  return gimnasio.nombre;
}

/**
 * Rutas de la tablet de entrada. No usan la sesión del panel y exigen un Origin permitido. Se
 * identifican con la cookie del dispositivo, que también se puede obtener aquí cambiando un
 * código de un solo uso. Con ella solo registran ingresos.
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

  /** Gasta el código y crea la tablet, todo o nada. */
  async function activarConCodigo(escrito: string) {
    const codigo = normalizarCodigoActivacion(escrito);
    if (codigo === null) throw codigoTabletInvalido();
    const codigoHash = hashDeToken(codigo);
    const activacion = await buscarActivacionPorHash(prisma, codigoHash);
    if (activacion === null) throw codigoTabletInvalido();
    const { gimnasioId, creadoPorId: usuarioId } = activacion;
    const token = generarRefreshToken();
    const gimnasio = await enContexto(prisma, { gimnasioId, usuarioId }, async (tx) => {
      const ahora = new Date();
      // Con dos a la vez, solo una lo marca: la otra ya no lo encuentra sin usar.
      const { count } = await tx.activacionTablet.updateMany({
        where: { gimnasioId, codigoHash, usadoEn: null, venceEn: { gt: ahora } },
        data: { usadoEn: ahora },
      });
      if (count !== 1) throw codigoTabletInvalido();
      await crearDispositivo(tx, {
        gimnasioId,
        usuarioId,
        nombre: activacion.nombre,
        tokenHash: hashDeToken(token),
        conCodigo: true,
      });
      return nombreDelGimnasio(tx, gimnasioId);
    });
    return { token, gimnasio };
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
          nombreDelGimnasio(tx, dispositivo.gimnasioId),
        );
        return { gimnasio };
      },
    );

    app.post(
      '/activar',
      {
        config: {
          publica: true,
          // Cuenta aparte de las otras rutas. El factor es 1 salvo en los E2E (ver config/env.ts).
          rateLimit: { ...LIMITE_ACTIVAR, max: LIMITE_ACTIVAR.max * config.FACTOR_LIMITES_AUTH },
        },
        schema: { body: esquemaActivarTablet, response: { 200: esquemaEstadoTablet } },
      },
      async (request, reply) => {
        verificarOrigen(request, config);
        const { token, gimnasio } = await activarConCodigo(request.body.codigo);
        // Solo cuando la transacción terminó bien.
        void reply.setCookie(nombre, token, opcionesCookieTablet(config));
        return { gimnasio };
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
