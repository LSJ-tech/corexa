import { randomBytes, randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  type DatosCambioPassword,
  type DatosLogin,
  type UsuarioSesion,
} from '@corexa/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../../config/env.js';
import {
  buscarCredenciales,
  buscarSesionPorHash,
  enContexto,
  type ClienteBD,
  type ClienteTx,
  type ContextoBD,
  type Credenciales,
  type SesionGuardada,
} from '../../lib/db/index.js';
import { errorDeValidacion, noAutenticado } from '../../lib/errores.js';
import { hashearPassword, necesitaRehash, verificarPassword } from '../../lib/password.js';
import { contextoDe, type ClaimsAcceso, type Identidad } from '../../plugins/autenticacion.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { terminosPendientes } from '../terminos/estado.js';
import { generarRefreshToken, hashDeToken } from './sesion-http.js';
import { HORAS_DE_SOPORTE, prepararSoporte } from './soporte.js';

/** Tras 5 contraseñas incorrectas seguidas, la cuenta se bloquea 15 minutos. */
export const MAX_INTENTOS_FALLIDOS = 5;
export const MINUTOS_DE_BLOQUEO = 15;

/**
 * Plazo en que un refresh token recién rotado se acepta otra vez si su reemplazo no se ha usado: la
 * respuesta pudo perderse al recargar o por un corte (diseño 2026-12-29). Cuenta desde la primera
 * rotación.
 */
export const MARGEN_RENOVACION_SEGUNDOS = 30;

/** Mismo mensaje para todo fallo de login: no revela si la cuenta existe, está bloqueada o inactiva. */
const MENSAJE_CREDENCIALES = 'Correo o contraseña incorrectos.';

export interface Dispositivo {
  ip: string;
  userAgent: string | undefined;
}

export interface SesionIniciada {
  accessToken: string;
  expiraEn: string;
  refreshToken: string;
  usuario: UsuarioSesion;
}

export interface DependenciasAuth {
  prisma: ClienteBD;
  config: Config;
  firmarAcceso: (claims: ClaimsAcceso) => Promise<string>;
  log: FastifyBaseLogger;
  ahora?: () => Date;
}

/** La rotación encontró la sesión ya revocada: otra solicitud se adelantó. */
class CarreraDeRefresh extends Error {}

/** Lo que cambia al renovar: el refresh token nuevo y los datos vigentes del usuario. */
type Renovacion = Pick<SesionIniciada, 'refreshToken' | 'usuario'>;

function contextoDeSesion(s: { usuarioId: string; gimnasioId: string | null }): ContextoBD {
  return { usuarioId: s.usuarioId, gimnasioId: s.gimnasioId };
}

function contextoDeCredenciales(c: { id: string; gimnasioId: string | null }): ContextoBD {
  return { usuarioId: c.id, gimnasioId: c.gimnasioId };
}

async function usuarioDeSesion(tx: ClienteTx, usuarioId: string): Promise<UsuarioSesion> {
  const usuario = await tx.usuario.findUniqueOrThrow({
    where: { id: usuarioId },
    select: {
      id: true,
      nombre: true,
      email: true,
      rol: true,
      debeCambiarPassword: true,
      gimnasio: { select: { id: true, nombre: true, listaRescate: true, actualizarDatos: true } },
      soporteDeId: true,
    },
  });
  const { soporteDeId, ...datos } = usuario;
  const soporte = soporteDeId !== null;
  return {
    ...datos,
    soporte,
    terminosPendientes: await terminosPendientes(tx, {
      rol: datos.rol,
      gimnasioId: datos.gimnasio?.id ?? null,
      soporte,
    }),
  };
}

export function crearServicioAuth({
  prisma,
  config,
  firmarAcceso,
  log,
  ahora = () => new Date(),
}: DependenciasAuth) {
  // Hash de una contraseña aleatoria: se verifica contra él cuando el correo no existe
  // o la cuenta está bloqueada, para que el tiempo de respuesta sea el mismo.
  let hashFicticio: Promise<string> | undefined;
  const obtenerHashFicticio = () =>
    (hashFicticio ??= hashearPassword(randomBytes(24).toString('base64url')));

  const enSegundos = (segundos: number) => new Date(ahora().getTime() + segundos * 1000);

  async function emitirAcceso(usuario: UsuarioSesion, familiaId: string) {
    const accessToken = await firmarAcceso({
      sub: usuario.id,
      gid: usuario.gimnasio?.id ?? null,
      rol: usuario.rol,
      fam: familiaId,
    });
    return { accessToken, expiraEn: enSegundos(config.ACCESS_TOKEN_TTL).toISOString() };
  }

  async function revocarFamilia(
    tx: ClienteTx,
    familiaId: string,
    motivo: 'logout' | 'reuso' | 'desactivacion',
  ): Promise<void> {
    await tx.sesion.updateMany({
      where: { familiaId, revocadaEn: null },
      data: { revocadaEn: ahora(), motivoRevocacion: motivo },
    });
  }

  async function registrarIntentoFallido(credenciales: Credenciales, ip: string): Promise<void> {
    await enContexto(prisma, contextoDeCredenciales(credenciales), async (tx) => {
      const { intentosFallidos } = await tx.usuario.update({
        where: { id: credenciales.id },
        data: { intentosFallidos: { increment: 1 } },
        select: { intentosFallidos: true },
      });
      if (intentosFallidos < MAX_INTENTOS_FALLIDOS) return;

      const bloqueadoHasta = new Date(ahora().getTime() + MINUTOS_DE_BLOQUEO * 60_000);
      await tx.usuario.update({
        where: { id: credenciales.id },
        data: { intentosFallidos: 0, bloqueadoHasta },
      });
      await registrarAuditoria(tx, {
        gimnasioId: credenciales.gimnasioId,
        usuarioId: credenciales.id,
        accion: ACCIONES_AUDITORIA.LOGIN_FALLIDO_REPETIDO,
        entidad: 'usuario',
        entidadId: credenciales.id,
        datos: {
          intentos: MAX_INTENTOS_FALLIDOS,
          bloqueadoHasta: bloqueadoHasta.toISOString(),
          ip,
        },
      });
      log.warn({ usuarioId: credenciales.id }, 'cuenta bloqueada por intentos fallidos repetidos');
    });
  }

  async function vencimientoDe(tx: ClienteTx, usuarioId: string, familiaId: string) {
    const normal = enSegundos(config.REFRESH_TOKEN_TTL);
    const { soporteDeId } = await tx.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
      select: { soporteDeId: true },
    });
    if (soporteDeId === null) return normal;
    // Una sesión de soporte ya abierta conserva su vencimiento: renovar no la alarga.
    const anterior = await tx.sesion.findFirst({
      where: { usuarioId, familiaId },
      orderBy: { expiraEn: 'asc' },
      select: { expiraEn: true },
    });
    if (anterior !== null) return anterior.expiraEn;
    const limite = enSegundos(HORAS_DE_SOPORTE * 3_600);
    return limite < normal ? limite : normal;
  }

  async function crearSesion(
    tx: ClienteTx,
    usuarioId: string,
    familiaId: string,
    dispositivo: Dispositivo,
  ) {
    const refreshToken = generarRefreshToken();
    const sesion = await tx.sesion.create({
      data: {
        usuarioId,
        familiaId,
        refreshTokenHash: hashDeToken(refreshToken),
        expiraEn: await vencimientoDe(tx, usuarioId, familiaId),
        ip: dispositivo.ip.slice(0, 45),
        userAgent: dispositivo.userAgent?.slice(0, 512) ?? null,
      },
      select: { id: true },
    });
    return { refreshToken, sesionId: sesion.id };
  }

  /** Revoca toda la familia ante la reutilización de un refresh token y lo audita. */
  async function tratarReuso(
    sesion: { usuarioId: string; gimnasioId: string | null; familiaId: string },
    ip: string,
  ): Promise<never> {
    await enContexto(prisma, contextoDeSesion(sesion), async (tx) => {
      await revocarFamilia(tx, sesion.familiaId, 'reuso');
      await registrarAuditoria(tx, {
        gimnasioId: sesion.gimnasioId,
        usuarioId: sesion.usuarioId,
        accion: ACCIONES_AUDITORIA.REUSO_REFRESH,
        entidad: 'sesion',
        entidadId: sesion.familiaId,
        datos: { ip },
      });
    });
    log.warn({ usuarioId: sesion.usuarioId }, 'reutilización de refresh token: familia revocada');
    throw noAutenticado();
  }

  /** Lo que exige toda renovación: sesión sin vencer y usuario y gimnasio activos. */
  async function exigirSesionUtilizable(sesion: SesionGuardada): Promise<void> {
    if (sesion.expiraEn <= ahora()) throw noAutenticado();
    if (sesion.usuarioActivo && sesion.gimnasioActivo !== false) return;
    await enContexto(prisma, contextoDeSesion(sesion), (tx) =>
      revocarFamilia(tx, sesion.familiaId, 'desactivacion'),
    );
    throw noAutenticado();
  }

  /** La renovación normal: revoca el token presentado y entrega su reemplazo. */
  function rotar(sesion: SesionGuardada, dispositivo: Dispositivo): Promise<Renovacion> {
    return enContexto(prisma, contextoDeSesion(sesion), async (tx) => {
      const nueva = await crearSesion(tx, sesion.usuarioId, sesion.familiaId, dispositivo);
      // Solo una solicitud puede rotar la sesión: la condición revocadaEn = null lo garantiza.
      const { count } = await tx.sesion.updateMany({
        where: { id: sesion.id, revocadaEn: null },
        data: {
          revocadaEn: ahora(),
          motivoRevocacion: 'rotacion',
          reemplazadaPorId: nueva.sesionId,
        },
      });
      if (count === 0) throw new CarreraDeRefresh();
      return {
        refreshToken: nueva.refreshToken,
        usuario: await usuarioDeSesion(tx, sesion.usuarioId),
      };
    });
  }

  /**
   * Repite la rotación de un token ya rotado: su reemplazo sin usar se revoca y se entrega otro, así
   * nunca quedan dos vigentes. Devuelve null, sin cambiar nada, si el reemplazo ya se usó o se cerró.
   */
  function repetirRotacion(
    sesion: SesionGuardada,
    dispositivo: Dispositivo,
  ): Promise<Renovacion | null> {
    return enContexto(prisma, contextoDeSesion(sesion), async (tx) => {
      // El bloqueo pone en fila a las repeticiones del mismo token: el reemplazo se lee después.
      await tx.$queryRaw`SELECT id FROM sesiones WHERE id = ${sesion.id}::uuid FOR UPDATE`;
      const { reemplazadaPorId } = await tx.sesion.findUniqueOrThrow({
        where: { id: sesion.id },
        select: { reemplazadaPorId: true },
      });
      if (reemplazadaPorId === null) return null;
      const { count } = await tx.sesion.updateMany({
        where: { id: reemplazadaPorId, revocadaEn: null },
        data: { revocadaEn: ahora(), motivoRevocacion: 'rotacion' },
      });
      if (count === 0) return null;
      const nueva = await crearSesion(tx, sesion.usuarioId, sesion.familiaId, dispositivo);
      // Su revocadaEn no cambia: el margen no se alarga.
      await tx.sesion.update({
        where: { id: sesion.id },
        data: { reemplazadaPorId: nueva.sesionId },
        select: { id: true },
      });
      return {
        refreshToken: nueva.refreshToken,
        usuario: await usuarioDeSesion(tx, sesion.usuarioId),
      };
    });
  }

  /** Un token revocado solo pasa si se rotó hace muy poco y su reemplazo sigue sin usar. */
  async function renovarRevocada(
    sesion: SesionGuardada,
    dispositivo: Dispositivo,
  ): Promise<Renovacion> {
    // Uno de una sesión cerrada (logout, cambio de contraseña, desactivación) solo deja de servir.
    // Uno ya rotado que vuelve a aparecer fuera de las condiciones es una posible copia robada.
    const { revocadaEn, motivoRevocacion } = sesion;
    if (revocadaEn === null || motivoRevocacion !== 'rotacion') throw noAutenticado();
    const transcurrido = ahora().getTime() - revocadaEn.getTime();
    if (transcurrido > MARGEN_RENOVACION_SEGUNDOS * 1000) {
      return tratarReuso(sesion, dispositivo.ip);
    }
    await exigirSesionUtilizable(sesion);
    const repetida = await repetirRotacion(sesion, dispositivo);
    if (repetida === null) return tratarReuso(sesion, dispositivo.ip);
    log.info(
      { usuarioId: sesion.usuarioId },
      'renovación repetida dentro del margen: se reemplaza el refresh token sin usar',
    );
    return repetida;
  }

  async function renovarVigente(
    sesion: SesionGuardada,
    hash: string,
    dispositivo: Dispositivo,
  ): Promise<Renovacion> {
    await exigirSesionUtilizable(sesion);
    try {
      return await rotar(sesion, dispositivo);
    } catch (error) {
      if (!(error instanceof CarreraDeRefresh)) throw error;
    }
    // Otra solicitud la revocó primero: se aplica la regla una sola vez, con lo que hay en la base.
    const actual = await buscarSesionPorHash(prisma, hash);
    if (actual === null) throw noAutenticado();
    return renovarRevocada(actual, dispositivo);
  }

  /** Cierra toda la familia de sesiones del refresh token, si sigue vigente. */
  async function cerrarSesion(refreshToken: string | undefined): Promise<void> {
    if (refreshToken === undefined) return;
    const sesion = await buscarSesionPorHash(prisma, hashDeToken(refreshToken));
    // Sin sesión, `revocadaEn` es undefined: tampoco es null y también se sale.
    if (sesion?.revocadaEn !== null) return;
    await enContexto(prisma, { usuarioId: sesion.usuarioId, gimnasioId: sesion.gimnasioId }, (tx) =>
      revocarFamilia(tx, sesion.familiaId, 'logout'),
    );
  }

  return {
    async iniciarSesion(datos: DatosLogin, dispositivo: Dispositivo): Promise<SesionIniciada> {
      const credenciales = await buscarCredenciales(prisma, datos.email);

      const bloqueadoHasta = credenciales?.bloqueadoHasta ?? null;
      const bloqueada = bloqueadoHasta !== null && bloqueadoHasta > ahora();
      if (credenciales === null || bloqueada) {
        await verificarPassword(await obtenerHashFicticio(), datos.password);
        throw noAutenticado(MENSAJE_CREDENCIALES);
      }

      if (!(await verificarPassword(credenciales.passwordHash, datos.password))) {
        await registrarIntentoFallido(credenciales, dispositivo.ip);
        throw noAutenticado(MENSAJE_CREDENCIALES);
      }
      if (!credenciales.activo || credenciales.gimnasioActivo === false) {
        throw noAutenticado(MENSAJE_CREDENCIALES);
      }

      const nuevoHash = necesitaRehash(credenciales.passwordHash)
        ? await hashearPassword(datos.password)
        : null;
      const familiaId = randomUUID();

      const { refreshToken, usuario } = await enContexto(
        prisma,
        contextoDeCredenciales(credenciales),
        async (tx) => {
          // Solo si la contraseña sigue siendo la que se verificó: un restablecimiento pudo
          // confirmar en medio, y entonces ni se pisa la nueva ni se abre la sesión.
          const { count } = await tx.usuario.updateMany({
            where: { id: credenciales.id, passwordHash: credenciales.passwordHash },
            data: {
              intentosFallidos: 0,
              bloqueadoHasta: null,
              ultimoLogin: ahora(),
              ...(nuevoHash === null ? {} : { passwordHash: nuevoHash }),
            },
          });
          if (count === 0) throw noAutenticado(MENSAJE_CREDENCIALES);
          const nueva = await crearSesion(tx, credenciales.id, familiaId, dispositivo);
          return {
            refreshToken: nueva.refreshToken,
            usuario: await usuarioDeSesion(tx, credenciales.id),
          };
        },
      );

      return { ...(await emitirAcceso(usuario, familiaId)), refreshToken, usuario };
    },

    async renovarSesion(refreshToken: string, dispositivo: Dispositivo): Promise<SesionIniciada> {
      const hash = hashDeToken(refreshToken);
      const sesion = await buscarSesionPorHash(prisma, hash);
      if (sesion === null) throw noAutenticado();

      const renovacion =
        sesion.revocadaEn === null
          ? await renovarVigente(sesion, hash, dispositivo)
          : await renovarRevocada(sesion, dispositivo);

      return { ...(await emitirAcceso(renovacion.usuario, sesion.familiaId)), ...renovacion };
    },

    /**
     * Abre una sesión de soporte en el gimnasio. La del superadmin sigue abierta: la de soporte va en
     * su propia cookie, y salir del soporte vuelve a la del superadmin.
     */
    async abrirSoporte(
      superadmin: Identidad,
      gimnasioId: string,
      dispositivo: Dispositivo,
    ): Promise<SesionIniciada> {
      const soporteId = await prepararSoporte(prisma, superadmin, gimnasioId);
      const familiaId = randomUUID();
      const { refreshToken, usuario } = await enContexto(
        prisma,
        { usuarioId: soporteId, gimnasioId },
        async (tx) => {
          const nueva = await crearSesion(tx, soporteId, familiaId, dispositivo);
          return {
            refreshToken: nueva.refreshToken,
            usuario: await usuarioDeSesion(tx, soporteId),
          };
        },
      );
      return { ...(await emitirAcceso(usuario, familiaId)), refreshToken, usuario };
    },

    cerrarSesion,

    /**
     * Sale del soporte: cierra la sesión de soporte de este navegador. Si una sesión de soporte quedó
     * en la cookie normal (abierta antes de separar las cookies), también se cierra.
     */
    async cerrarSoporte(
      tokenSoporte: string | undefined,
      tokenNormal: string | undefined,
    ): Promise<void> {
      await cerrarSesion(tokenSoporte);
      if (tokenNormal === undefined) return;
      const sesion = await buscarSesionPorHash(prisma, hashDeToken(tokenNormal));
      if (sesion?.revocadaEn !== null) return;
      const contexto = { usuarioId: sesion.usuarioId, gimnasioId: sesion.gimnasioId };
      const { soporteDeId } = await enContexto(prisma, contexto, (tx) =>
        tx.usuario.findUniqueOrThrow({
          where: { id: sesion.usuarioId },
          select: { soporteDeId: true },
        }),
      );
      if (soporteDeId !== null) {
        await enContexto(prisma, contexto, (tx) => revocarFamilia(tx, sesion.familiaId, 'logout'));
      }
    },

    async cambiarPassword(identidad: Identidad, datos: DatosCambioPassword): Promise<void> {
      const contexto = contextoDe(identidad);
      const { passwordHash } = await enContexto(prisma, contexto, (tx) =>
        tx.usuario.findUniqueOrThrow({
          where: { id: identidad.usuarioId },
          select: { passwordHash: true },
        }),
      );
      const actualIncorrecta = () =>
        errorDeValidacion([
          { campo: 'passwordActual', mensaje: 'La contraseña actual no es correcta.' },
        ]);
      if (!(await verificarPassword(passwordHash, datos.passwordActual))) throw actualIncorrecta();
      const nuevoHash = await hashearPassword(datos.passwordNueva);

      await enContexto(prisma, contexto, async (tx) => {
        // Solo si sigue siendo la contraseña verificada (pudo restablecerse en medio).
        const { count } = await tx.usuario.updateMany({
          where: { id: identidad.usuarioId, passwordHash },
          data: { passwordHash: nuevoHash, debeCambiarPassword: false },
        });
        if (count === 0) throw actualIncorrecta();
        // Las demás sesiones (otros dispositivos) se cierran; la actual sigue.
        await tx.sesion.updateMany({
          where: {
            usuarioId: identidad.usuarioId,
            familiaId: { not: identidad.familiaId },
            revocadaEn: null,
          },
          data: { revocadaEn: ahora(), motivoRevocacion: 'cambio_password' },
        });
        await registrarAuditoria(tx, {
          gimnasioId: identidad.gimnasioId,
          usuarioId: identidad.usuarioId,
          accion: ACCIONES_AUDITORIA.CAMBIO_PASSWORD,
          entidad: 'usuario',
          entidadId: identidad.usuarioId,
        });
      });
    },

    async obtenerUsuario(identidad: Identidad): Promise<UsuarioSesion> {
      return enContexto(prisma, contextoDe(identidad), (tx) =>
        usuarioDeSesion(tx, identidad.usuarioId),
      );
    },
  };
}

export type ServicioAuth = ReturnType<typeof crearServicioAuth>;
