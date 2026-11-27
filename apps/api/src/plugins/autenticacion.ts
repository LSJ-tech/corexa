import { CODIGOS_ERROR, ROLES, type Rol } from '@corexa/shared';
import jwt from '@fastify/jwt';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config/env.js';
import { enContexto, type ClienteBD, type ContextoBD } from '../lib/db/index.js';
import { ErrorApp, noAutenticado } from '../lib/errores.js';

export const EMISOR_TOKEN = 'corexa-api';
export const AUDIENCIA_TOKEN = 'corexa-admin';

/** Contenido del access token: solo identificadores, sin datos personales. */
export interface ClaimsAcceso {
  /** Id del usuario. */
  sub: string;
  /** Id del gimnasio; nulo para el superadmin. */
  gid: string | null;
  rol: Rol;
  /** Familia de sesión: permite invalidar el token al cerrar sesión o al revocarla. */
  fam: string;
}

/** Identidad verificada de la request. Es la única fuente del gimnasio para RLS. */
export interface Identidad {
  usuarioId: string;
  gimnasioId: string | null;
  rol: Rol;
  familiaId: string;
  debeCambiarPassword: boolean;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: ClaimsAcceso;
    user: ClaimsAcceso;
  }
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /** La ruta no exige autenticación. Por defecto, todas la exigen. */
    publica?: boolean;
    /** La ruta se puede usar con contraseña temporal (cambiarla, ver el propio perfil, salir). */
    permitirPasswordTemporal?: boolean;
  }
  interface FastifyRequest {
    identidad: Identidad | null;
  }
}

const UUID = z.uuid();
const esquemaClaims = z.object({
  sub: UUID,
  gid: UUID.nullable(),
  rol: z.enum(ROLES),
  fam: UUID,
});

/**
 * Verifica en la base que el token siga valiendo: usuario activo, mismo rol y
 * gimnasio que el token, gimnasio activo y familia de sesión vigente. Así, desactivar
 * a alguien o cerrar sesión surte efecto de inmediato, sin esperar que expire el token.
 */
async function sesionVigente(
  prisma: ClienteBD,
  claims: ClaimsAcceso,
): Promise<{ debeCambiarPassword: boolean } | null> {
  const contexto: ContextoBD = { usuarioId: claims.sub, gimnasioId: claims.gid };
  return enContexto(prisma, contexto, async (tx) => {
    const usuario = await tx.usuario.findUnique({
      where: { id: claims.sub },
      select: {
        activo: true,
        rol: true,
        gimnasioId: true,
        debeCambiarPassword: true,
        gimnasio: { select: { activo: true } },
      },
    });
    if (
      usuario === null ||
      !usuario.activo ||
      usuario.rol !== claims.rol ||
      usuario.gimnasioId !== claims.gid ||
      usuario.gimnasio?.activo === false
    ) {
      return null;
    }
    const sesion = await tx.sesion.findFirst({
      where: {
        usuarioId: claims.sub,
        familiaId: claims.fam,
        revocadaEn: null,
        expiraEn: { gt: new Date() },
      },
      select: { id: true },
    });
    return sesion === null ? null : { debeCambiarPassword: usuario.debeCambiarPassword };
  });
}

export async function registrarAutenticacion(
  app: FastifyInstance,
  config: Config,
  prisma: ClienteBD,
): Promise<void> {
  await app.register(jwt, {
    secret: config.JWT_ACCESS_SECRET,
    sign: {
      algorithm: 'HS256',
      iss: EMISOR_TOKEN,
      aud: AUDIENCIA_TOKEN,
      expiresIn: config.ACCESS_TOKEN_TTL * 1000,
    },
    verify: { algorithms: ['HS256'], allowedIss: EMISOR_TOKEN, allowedAud: AUDIENCIA_TOKEN },
  });

  app.decorateRequest('identidad', null);

  // Seguro por defecto: toda ruta exige autenticación salvo que se marque `publica`.
  app.addHook('onRequest', async (request: FastifyRequest) => {
    if (request.is404 || request.routeOptions.config.publica === true) return;

    let claims: ClaimsAcceso;
    try {
      claims = esquemaClaims.parse(await request.jwtVerify());
    } catch {
      throw noAutenticado();
    }

    const estado = await sesionVigente(prisma, claims);
    if (estado === null) throw noAutenticado();

    request.identidad = {
      usuarioId: claims.sub,
      gimnasioId: claims.gid,
      rol: claims.rol,
      familiaId: claims.fam,
      debeCambiarPassword: estado.debeCambiarPassword,
    };

    if (
      estado.debeCambiarPassword &&
      request.routeOptions.config.permitirPasswordTemporal !== true
    ) {
      throw new ErrorApp(
        403,
        CODIGOS_ERROR.CAMBIO_PASSWORD_REQUERIDO,
        'Debes cambiar tu contraseña antes de continuar.',
      );
    }
  });
}

/** Identidad de una ruta protegida. Si falta, la ruta se registró mal: responde 401. */
export function identidadDe(request: FastifyRequest): Identidad {
  if (request.identidad === null) throw noAutenticado();
  return request.identidad;
}

export function contextoDe(identidad: Identidad): ContextoBD {
  return { usuarioId: identidad.usuarioId, gimnasioId: identidad.gimnasioId };
}
