import type { PrismaClient } from '../../generated/prisma/client.js';
import type { ClienteTx } from './transaccion.js';

/**
 * Únicos accesos a la base sin contexto de gimnasio. Los necesitan el login, el refresh
 * y la recuperación de contraseña, que ocurren antes de saber quién es el usuario, y la
 * tarea de recordatorios, la tablet de entrada y su activación, el cartel de ingreso, el QR de
 * datos del socio, la página del adulto que autoriza a un menor, el enlace de pago, el carnet del
 * socio, el enlace para dejar de recibir correos
 * y los avisos de Mercado Pago y de Meta, que no tienen usuario.
 * Usan funciones SECURITY DEFINER que devuelven solo lo necesario. Cualquier otra consulta va por
 * `enContexto`.
 */

export interface Credenciales {
  id: string;
  gimnasioId: string | null;
  rol: 'superadmin' | 'admin' | 'staff' | 'entrenador';
  passwordHash: string;
  activo: boolean;
  debeCambiarPassword: boolean;
  bloqueadoHasta: Date | null;
  /** Nulo para el superadmin, que no tiene gimnasio. */
  gimnasioActivo: boolean | null;
}

export interface SesionGuardada {
  id: string;
  usuarioId: string;
  familiaId: string;
  expiraEn: Date;
  revocadaEn: Date | null;
  /** Por qué se revocó: solo "rotacion" indica una posible reutilización del token. */
  motivoRevocacion: string | null;
  gimnasioId: string | null;
  usuarioActivo: boolean;
  gimnasioActivo: boolean | null;
}

export async function buscarCredenciales(
  prisma: PrismaClient,
  email: string,
): Promise<Credenciales | null> {
  const filas = await prisma.$queryRaw<Credenciales[]>`
    SELECT id::text AS "id", gimnasio_id::text AS "gimnasioId", rol::text AS "rol",
           password_hash AS "passwordHash", activo AS "activo",
           debe_cambiar_password AS "debeCambiarPassword", bloqueado_hasta AS "bloqueadoHasta",
           gimnasio_activo AS "gimnasioActivo"
    FROM auth_credenciales_por_email(${email})`;
  return filas[0] ?? null;
}

export async function buscarSesionPorHash(
  prisma: PrismaClient,
  hashRefresh: string,
): Promise<SesionGuardada | null> {
  const filas = await prisma.$queryRaw<SesionGuardada[]>`
    SELECT id::text AS "id", usuario_id::text AS "usuarioId", familia_id::text AS "familiaId",
           expira_en AS "expiraEn", revocada_en AS "revocadaEn",
           motivo_revocacion::text AS "motivoRevocacion",
           gimnasio_id::text AS "gimnasioId", usuario_activo AS "usuarioActivo",
           gimnasio_activo AS "gimnasioActivo"
    FROM auth_sesion_por_hash(${hashRefresh})`;
  return filas[0] ?? null;
}

/** La tablet de un token vigente (no revocada y de un gimnasio activo), o null. */
export async function buscarDispositivoPorHash(
  prisma: PrismaClient,
  tokenHash: string,
): Promise<{ id: string; gimnasioId: string; creadoPorId: string } | null> {
  const filas = await prisma.$queryRaw<{ id: string; gimnasioId: string; creadoPorId: string }[]>`
    SELECT id::text AS "id", gimnasio_id::text AS "gimnasioId", creado_por::text AS "creadoPorId"
    FROM dispositivo_por_token(${tokenHash})`;
  return filas[0] ?? null;
}

/**
 * El código pendiente para activar una tablet, o null. Tampoco resuelve usado, vencido, con su
 * autor desactivado ni con el gimnasio inactivo.
 */
export async function buscarActivacionPorHash(
  prisma: PrismaClient,
  codigoHash: string,
): Promise<{ gimnasioId: string; creadoPorId: string; nombre: string } | null> {
  const filas = await prisma.$queryRaw<
    { gimnasioId: string; creadoPorId: string; nombre: string }[]
  >`
    SELECT gimnasio_id::text AS "gimnasioId", creado_por::text AS "creadoPorId",
           nombre AS "nombre"
    FROM activacion_por_codigo(${codigoHash})`;
  return filas[0] ?? null;
}

/** El cartel de ingreso activo de un código, con su gimnasio, o null. */
export async function buscarCartelPorCodigo(
  prisma: PrismaClient,
  codigo: string,
): Promise<{ id: string; gimnasioId: string; creadoPorId: string; gimnasio: string } | null> {
  const filas = await prisma.$queryRaw<
    { id: string; gimnasioId: string; creadoPorId: string; gimnasio: string }[]
  >`
    SELECT id::text AS "id", gimnasio_id::text AS "gimnasioId", creado_por::text AS "creadoPorId",
           gimnasio AS "gimnasio"
    FROM cartel_por_codigo(${codigo})`;
  return filas[0] ?? null;
}

/**
 * El código activo de "Actualiza tus datos", con su gimnasio, o null. Tampoco resuelve con la
 * función apagada ni con el gimnasio inactivo.
 */
export async function buscarCodigoDatos(
  prisma: PrismaClient,
  codigo: string,
): Promise<{ id: string; gimnasioId: string; creadoPorId: string; gimnasio: string } | null> {
  const filas = await prisma.$queryRaw<
    { id: string; gimnasioId: string; creadoPorId: string; gimnasio: string }[]
  >`
    SELECT id::text AS "id", gimnasio_id::text AS "gimnasioId", creado_por::text AS "creadoPorId",
           gimnasio AS "gimnasio"
    FROM codigo_datos_por_codigo(${codigo})`;
  return filas[0] ?? null;
}

/**
 * La petición de autorización de un enlace que todavía se puede responder, con su gimnasio, o
 * null. Tampoco resuelve con la función apagada ni con el gimnasio inactivo.
 */
export async function buscarAutorizacionPorCodigo(
  prisma: PrismaClient,
  codigo: string,
): Promise<{ id: string; gimnasioId: string; gimnasio: string } | null> {
  const filas = await prisma.$queryRaw<{ id: string; gimnasioId: string; gimnasio: string }[]>`
    SELECT id::text AS "id", gimnasio_id::text AS "gimnasioId", gimnasio AS "gimnasio"
    FROM autorizacion_por_codigo(${codigo})`;
  return filas[0] ?? null;
}

/**
 * El socio del enlace de un carnet, con su gimnasio, o null. Tampoco resuelve con la función
 * apagada, con el gimnasio inactivo ni con los datos del socio eliminados.
 */
export async function buscarCarnetPorCodigo(
  prisma: PrismaClient,
  codigo: string,
): Promise<{ gimnasioId: string; socioId: string; gimnasio: string } | null> {
  const filas = await prisma.$queryRaw<{ gimnasioId: string; socioId: string; gimnasio: string }[]>`
    SELECT gimnasio_id::text AS "gimnasioId", socio_id::text AS "socioId", gimnasio AS "gimnasio"
    FROM carnet_por_codigo(${codigo})`;
  return filas[0] ?? null;
}

/**
 * El socio del enlace para dejar de recibir correos, con su gimnasio, o null. Sirve con el
 * gimnasio inactivo, pero no con los datos del socio eliminados.
 */
export async function buscarSocioPorCodigoAvisos(
  prisma: PrismaClient,
  codigo: string,
): Promise<{ gimnasioId: string; socioId: string; gimnasio: string } | null> {
  const filas = await prisma.$queryRaw<{ gimnasioId: string; socioId: string; gimnasio: string }[]>`
    SELECT gimnasio_id::text AS "gimnasioId", socio_id::text AS "socioId", gimnasio AS "gimnasio"
    FROM socio_por_codigo_avisos(${codigo})`;
  return filas[0] ?? null;
}

/** El enlace de pago vigente de un código (no revocado y de un gimnasio activo), o null. */
export async function buscarEnlacePorCodigo(
  prisma: PrismaClient,
  codigo: string,
): Promise<{ enlaceId: string; gimnasioId: string; socioId: string; gimnasio: string } | null> {
  const filas = await prisma.$queryRaw<
    { enlaceId: string; gimnasioId: string; socioId: string; gimnasio: string }[]
  >`
    SELECT id::text AS "enlaceId", gimnasio_id::text AS "gimnasioId", socio_id::text AS "socioId",
           gimnasio AS "gimnasio"
    FROM enlace_pago_por_codigo(${codigo})`;
  return filas[0] ?? null;
}

/**
 * El gimnasio de un código de avisos de Mercado Pago, o null. Sirve con la cuenta apagada
 * (pueden llegar avisos de pagos ya hechos), pero no sin cuenta conectada ni con el gimnasio
 * inactivo.
 */
export async function buscarCuentaPorCodigoAviso(
  prisma: PrismaClient,
  codigo: string,
): Promise<{ gimnasioId: string } | null> {
  const filas = await prisma.$queryRaw<{ gimnasioId: string }[]>`
    SELECT gimnasio_id::text AS "gimnasioId" FROM cuenta_cobro_por_codigo_aviso(${codigo})`;
  return filas[0] ?? null;
}

/**
 * El gimnasio conectado a un número de WhatsApp, o null. Tampoco resuelve con el gimnasio
 * inactivo.
 */
export async function buscarGimnasioPorNumeroWhatsapp(
  prisma: PrismaClient,
  phoneNumberId: string,
): Promise<string | null> {
  const filas = await prisma.$queryRaw<{ gimnasioId: string }[]>`
    SELECT gimnasio_id::text AS "gimnasioId" FROM gimnasio_por_numero_whatsapp(${phoneNumberId})`;
  return filas[0]?.gimnasioId ?? null;
}

/**
 * El gimnasio al que va una BAJA llegada a ese número, o null. A diferencia de las demás, sirve
 * con el gimnasio inactivo o desconectado y con un número que tuvo antes.
 */
export async function buscarGimnasioParaBajaWhatsapp(
  prisma: PrismaClient,
  phoneNumberId: string,
): Promise<string | null> {
  const filas = await prisma.$queryRaw<{ gimnasioId: string }[]>`
    SELECT gimnasio_id::text AS "gimnasioId" FROM gimnasio_para_baja_whatsapp(${phoneNumberId})`;
  return filas[0]?.gimnasioId ?? null;
}

/** Los gimnasios activos conectados a una cuenta de Meta: pueden ser varios del mismo dueño. */
export async function buscarGimnasiosPorCuentaWhatsapp(
  prisma: PrismaClient,
  wabaId: string,
): Promise<string[]> {
  const filas = await prisma.$queryRaw<{ gimnasioId: string }[]>`
    SELECT gimnasio_id::text AS "gimnasioId" FROM gimnasios_por_cuenta_whatsapp(${wabaId})`;
  return filas.map((f) => f.gimnasioId);
}

export interface GimnasioActivo {
  id: string;
  nombre: string;
}

/** Los gimnasios que recorre la tarea de recordatorios (solo id y nombre). */
export function gimnasiosParaJob(prisma: PrismaClient): Promise<GimnasioActivo[]> {
  return prisma.$queryRaw<GimnasioActivo[]>`
    SELECT id::text AS "id", nombre::text AS "nombre" FROM gimnasios_para_job()`;
}

/** Crea el enlace de una cuenta activa e invalida los anteriores; false si no corresponde. */
export async function crearTokenRecuperacion(
  prisma: PrismaClient,
  email: string,
  tokenHash: string,
): Promise<boolean> {
  const [fila] = await prisma.$queryRaw<{ creado: boolean }[]>`
    SELECT recuperacion_crear_token(${email}, ${tokenHash}) AS "creado"`;
  return fila?.creado === true;
}

/** Como `crearTokenRecuperacion`, para el enlace de un administrador nuevo (72 horas). */
export async function crearTokenInvitacion(
  prisma: PrismaClient,
  email: string,
  tokenHash: string,
): Promise<boolean> {
  const [fila] = await prisma.$queryRaw<{ creado: boolean }[]>`
    SELECT recuperacion_crear_invitacion(${email}, ${tokenHash}) AS "creado"`;
  return fila?.creado === true;
}

/** Dueño de un token que todavía sirve, o null. */
export async function buscarTokenRecuperacion(
  prisma: PrismaClient,
  tokenHash: string,
): Promise<{ usuarioId: string; gimnasioId: string | null } | null> {
  const filas = await prisma.$queryRaw<{ usuarioId: string; gimnasioId: string | null }[]>`
    SELECT usuario_id::text AS "usuarioId", gimnasio_id::text AS "gimnasioId"
    FROM recuperacion_buscar_token(${tokenHash})`;
  return filas[0] ?? null;
}

/** Marca el token como usado, dentro de la transacción con el contexto de su dueño. */
export async function consumirTokenRecuperacion(
  tx: ClienteTx,
  tokenHash: string,
): Promise<boolean> {
  const [fila] = await tx.$queryRaw<{ consumido: boolean }[]>`
    SELECT recuperacion_consumir_token(${tokenHash}) AS "consumido"`;
  return fila?.consumido === true;
}

/**
 * Borra de la papelera los socios eliminados hace más de 7 días y deja la huella en la
 * auditoría. La usan la tarea programada y el servidor; no hay ruta que la exponga.
 */
export async function purgarPapeleraSocios(prisma: PrismaClient): Promise<number> {
  const [fila] = await prisma.$queryRaw<{ cantidad: number }[]>`
    SELECT purgar_papelera_socios()::int AS "cantidad"`;
  return fila?.cantidad ?? 0;
}

/**
 * Borra los envíos de "Actualiza tus datos" que nadie revisó en 30 días y deja la huella en la
 * auditoría. La usan la tarea programada y el servidor; no hay ruta que la exponga.
 */
export async function purgarEnviosDatos(prisma: PrismaClient): Promise<number> {
  const [fila] = await prisma.$queryRaw<{ cantidad: number }[]>`
    SELECT purgar_envios_datos()::int AS "cantidad"`;
  return fila?.cantidad ?? 0;
}

/**
 * Borra las constancias de autorización de socios eliminados que cumplieron su plazo y deja la
 * huella en la auditoría. La usan la tarea programada y el servidor; no hay ruta que la exponga.
 */
export async function purgarAutorizaciones(prisma: PrismaClient): Promise<number> {
  const [fila] = await prisma.$queryRaw<{ cantidad: number }[]>`
    SELECT purgar_autorizaciones()::int AS "cantidad"`;
  return fila?.cantidad ?? 0;
}

/**
 * Borra las sesiones de más de 6 meses (salvo las vigentes) y quita la IP de la bitácora de esa
 * edad. La usan la tarea programada y el servidor; no hay ruta que la exponga.
 */
export async function purgarSesionesAntiguas(
  prisma: PrismaClient,
): Promise<{ sesiones: number; ips: number }> {
  const [fila] = await prisma.$queryRaw<{ sesiones: number; ips: number }[]>`
    SELECT sesiones, ips FROM purgar_sesiones_antiguas()`;
  return fila ?? { sesiones: 0, ips: 0 };
}

/**
 * Borra la bitácora de más de 2 años, salvo lo que el cobro automático consulta. La usan la tarea
 * programada y el servidor; no hay ruta que la exponga.
 */
export async function purgarAuditoriaAntigua(prisma: PrismaClient): Promise<number> {
  const [fila] = await prisma.$queryRaw<{ cantidad: number }[]>`
    SELECT purgar_auditoria_antigua()::int AS "cantidad"`;
  return fila?.cantidad ?? 0;
}

/**
 * Borra las cuentas de los gimnasios cancelados hace más de 2 años (de las que registraron algo
 * queda solo el nombre) y deja la huella en la auditoría. Si una falla, las demás se borran igual.
 * La usan la tarea programada y el servidor; no hay ruta que la exponga.
 */
export async function purgarCuentasVencidas(
  prisma: PrismaClient,
): Promise<{ eliminadas: number; fallidas: number; codigo: string | null }> {
  const [fila] = await prisma.$queryRaw<
    { eliminadas: number; fallidas: number; codigo: string | null }[]
  >`SELECT eliminadas, fallidas, codigo FROM purgar_cuentas_vencidas()`;
  return fila ?? { eliminadas: 0, fallidas: 0, codigo: null };
}

/**
 * Vacía el correo del pagador de los cobros automáticos cancelados hace más de 90 días y de las
 * inscripciones sin terminar de esa edad. La usan la tarea programada y el servidor; no hay ruta
 * que la exponga.
 */
export async function purgarCorreosCobro(prisma: PrismaClient): Promise<number> {
  const [fila] = await prisma.$queryRaw<{ cantidad: number }[]>`
    SELECT purgar_correos_cobro()::int AS "cantidad"`;
  return fila?.cantidad ?? 0;
}
