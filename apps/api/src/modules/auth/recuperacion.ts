import { randomBytes } from 'node:crypto';
import { ACCIONES_AUDITORIA, type DatosRestablecerPassword } from '@corexa/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../../config/env.js';
import {
  buscarTokenRecuperacion,
  consumirTokenRecuperacion,
  crearTokenInvitacion,
  crearTokenRecuperacion,
  enContexto,
  type ClienteBD,
  type ClienteTx,
} from '../../lib/db/index.js';
import { enlaceNoValido } from '../../lib/errores.js';
import { hashearPassword } from '../../lib/password.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import type { CorreoSimple } from '../mensajeria/canal.js';
import { boton, logoDe, nota, paginaCorreo, parrafo } from '../mensajeria/diseno.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { hashDeToken } from './sesion-http.js';

/**
 * Recuperación de contraseña por correo. El token (256 bits) solo viaja en el correo, en el
 * fragmento del enlace; la base guarda su SHA-256 y fija el vencimiento (30 minutos). El
 * token y el enlace nunca se registran en logs.
 */

export interface DependenciasRecuperacion {
  prisma: ClienteBD;
  config: Config;
  canales: Canales;
  log: FastifyBaseLogger;
}

/** El token solo viaja en el fragmento del enlace; la base guarda su SHA-256. */
const enlaceCon = (appUrl: string, token: string) => `${appUrl}/restablecer#token=${token}`;

/**
 * Enlace de 72 horas para que un administrador nuevo cree su contraseña; null si la cuenta
 * o su gimnasio no están activos.
 */
export async function crearEnlaceInvitacion(
  prisma: ClienteBD,
  appUrl: string,
  email: string,
): Promise<string | null> {
  const token = randomBytes(32).toString('base64url');
  const creado = await crearTokenInvitacion(prisma, email, hashDeToken(token));
  return creado ? enlaceCon(appUrl, token) : null;
}

function correoDeRecuperacion(
  destino: string,
  enlace: string,
  tokenHash: string,
  appUrl: string,
): CorreoSimple {
  const html = paginaCorreo(
    {
      gimnasio: null,
      logoUrl: logoDe(appUrl),
      titular: 'Cambia tu contraseña',
      bajada: 'Recibimos una solicitud para tu cuenta en COREXA Gym.',
    },
    [
      parrafo('Para elegir una nueva, usa este botón. Vence en 30 minutos y sirve una sola vez.'),
      boton('Elegir contraseña nueva', enlace),
      nota('Si no fuiste tú, ignora este correo: tu contraseña sigue igual.'),
    ],
  );
  return {
    html,
    destino,
    asunto: 'Cambia tu contraseña de COREXA Gym',
    texto: [
      'Hola, recibimos una solicitud para cambiar la contraseña de tu cuenta en COREXA Gym.',
      `Para elegir una nueva, abre este enlace (vence en 30 minutos y sirve una sola vez):\n${enlace}`,
      'Si no fuiste tú, ignora este correo: tu contraseña sigue igual.',
    ].join('\n\n'),
    claveIdempotencia: `recuperacion:${tokenHash}`,
  };
}

/** Cierra todas las sesiones del usuario del contexto. */
async function revocarSesiones(tx: ClienteTx, usuarioId: string): Promise<void> {
  const revocar = () =>
    tx.sesion.updateMany({
      where: { usuarioId, revocadaEn: null },
      data: { revocadaEn: new Date(), motivoRevocacion: 'cambio_password' },
    });
  // Dos pasadas: la segunda alcanza una sesión que otra solicitud haya rotado mientras
  // la primera esperaba por ella.
  await revocar();
  await revocar();
}

export function crearServicioRecuperacion({
  prisma,
  config,
  canales,
  log,
}: DependenciasRecuperacion) {
  return {
    /**
     * Crea el enlace y lo envía, solo si la cuenta existe y está activa. Se llama después
     * de responder: quien pide no puede saber qué pasó aquí.
     */
    async enviarEnlace(email: string): Promise<void> {
      if (!canales.correoPermitido(email)) return;
      const token = randomBytes(32).toString('base64url');
      const tokenHash = hashDeToken(token);
      if (!(await crearTokenRecuperacion(prisma, email, tokenHash))) return;

      const enlace = enlaceCon(config.APP_URL, token);
      const resultado = await canales.correo.enviarCorreo(
        correoDeRecuperacion(email, enlace, tokenHash, config.APP_URL),
      );
      if (!resultado.ok) {
        log.warn({ error: resultado.error }, 'no salió el correo de recuperación');
      }
    },

    async restablecer(
      { token, passwordNueva }: DatosRestablecerPassword,
      ip: string,
    ): Promise<void> {
      const tokenHash = hashDeToken(token);
      const duenio = await buscarTokenRecuperacion(prisma, tokenHash);
      if (duenio === null) throw enlaceNoValido();
      const passwordHash = await hashearPassword(passwordNueva);
      const { usuarioId, gimnasioId } = duenio;

      await enContexto(prisma, { usuarioId, gimnasioId }, async (tx) => {
        // De dos solicitudes a la vez, solo una consume el token.
        if (!(await consumirTokenRecuperacion(tx, tokenHash))) throw enlaceNoValido();
        await tx.usuario.update({
          where: { id: usuarioId },
          data: {
            passwordHash,
            debeCambiarPassword: false,
            intentosFallidos: 0,
            bloqueadoHasta: null,
          },
        });
        await revocarSesiones(tx, usuarioId);
        await registrarAuditoria(tx, {
          gimnasioId,
          usuarioId,
          accion: ACCIONES_AUDITORIA.RESTABLECER_PASSWORD,
          entidad: 'usuario',
          entidadId: usuarioId,
          datos: { ip },
        });
      });
    },
  };
}

export type ServicioRecuperacion = ReturnType<typeof crearServicioRecuperacion>;
