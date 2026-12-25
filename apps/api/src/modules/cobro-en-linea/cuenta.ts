import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  type EstadoCobroAutomatico,
  type EstadoCobroEnLinea,
} from '@corexa/shared';
import { z } from 'zod';
import { enContexto, type ClienteBD, type ClienteTx, type ContextoBD } from '../../lib/db/index.js';
import { cifrar, descifrar } from '../../lib/cifrado.js';
import { conflicto, ErrorApp, prohibido } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import {
  cancelarTodasDelGimnasio,
  contarCancelacionesSinAvisar,
  contarCobrosAutomaticosVivos,
  contarInscripcionesSinTerminar,
  hayCobroAutomaticoEnCurso,
} from '../cobro-automatico/cancelacion.js';
import { funcionesDelGimnasio } from '../plataforma/funciones.js';
import { MS_ESPERA_SIN_PAGO } from './cobros.js';
import { ErrorProveedorPagos, type ProveedorPagos, type TokensCuenta } from './proveedor.js';

/**
 * La cuenta de Mercado Pago de cada gimnasio: conectarla por OAuth, encender o apagar el cobro,
 * desconectarla y entregar un token vigente a quien tenga que hablar con Mercado Pago. Los tokens
 * se guardan cifrados y no salen nunca de aquí: ni en respuestas, ni en registros, ni en auditoría.
 */

/** Cuánto sirve el `state` de una conexión en curso. */
export const MINUTOS_VIGENCIA_STATE = 10;
const MS_POR_MINUTO = 60_000;
/** Se renueva el token cuando le queda menos que esto. */
export const MS_ANTES_DE_RENOVAR = 7 * 24 * 60 * MS_POR_MINUTO;

// ---------------------------------------------------------------------------
// El state de OAuth
// ---------------------------------------------------------------------------

const camposState = {
  u: z.uuid(),
  /** Hasta cuándo sirve, en milisegundos desde 1970. */
  e: z.number().int(),
  /** Número al azar de un solo uso: su hash queda en la cuenta que se está conectando. */
  n: z.string().min(16).max(64),
};
/** `ambito` dice qué cuenta se conecta: la de un gimnasio o la de la plataforma (sin gimnasio). */
const esquemaCargaState = z.discriminatedUnion('ambito', [
  z.object({ ambito: z.literal('gimnasio'), g: z.uuid(), ...camposState }),
  z.object({ ambito: z.literal('corexa'), ...camposState }),
]);

/** Para quién es la conexión. */
export type DestinoState =
  { ambito: 'gimnasio'; gimnasioId: string } | { ambito: 'corexa'; gimnasioId: null };

export type DatosState = DestinoState & { usuarioId: string; nonce: string };

export const hashDeNonce = (nonce: string): string =>
  createHash('sha256').update(nonce).digest('hex');

/** La firma lleva un prefijo propio: la misma clave firma también los tokens de sesión. */
function firmar(carga: string, secreto: string): Buffer {
  return createHmac('sha256', secreto).update(`mp-state.v1.${carga}`).digest();
}

/** `state` firmado, atado al ámbito (y su gimnasio) y al usuario que inicia la conexión. */
export function crearState(
  datos: DestinoState & { usuarioId: string },
  secreto: string,
  ahora: Date,
): { state: string; hash: string; expira: Date } {
  const nonce = randomBytes(24).toString('base64url');
  const expira = new Date(ahora.getTime() + MINUTOS_VIGENCIA_STATE * MS_POR_MINUTO);
  const carga = Buffer.from(
    JSON.stringify({
      ambito: datos.ambito,
      ...(datos.ambito === 'gimnasio' ? { g: datos.gimnasioId } : {}),
      u: datos.usuarioId,
      e: expira.getTime(),
      n: nonce,
    }),
  ).toString('base64url');
  const firma = firmar(carga, secreto).toString('base64url');
  return { state: `${carga}.${firma}`, hash: hashDeNonce(nonce), expira };
}

/** Los datos del `state` si la firma es válida y no venció; `null` en cualquier otro caso. */
export function leerState(state: string, secreto: string, ahora: Date): DatosState | null {
  const partes = state.split('.');
  if (partes.length !== 2) return null;
  const [carga = '', firma = ''] = partes;
  const esperada = firmar(carga, secreto);
  const recibida = Buffer.from(firma, 'base64url');
  if (recibida.length !== esperada.length || !timingSafeEqual(recibida, esperada)) return null;
  let contenido: unknown;
  try {
    contenido = JSON.parse(Buffer.from(carga, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const datos = esquemaCargaState.safeParse(contenido);
  if (!datos.success || datos.data.e <= ahora.getTime()) return null;
  const { u: usuarioId, n: nonce } = datos.data;
  return datos.data.ambito === 'gimnasio'
    ? { ambito: 'gimnasio', gimnasioId: datos.data.g, usuarioId, nonce }
    : { ambito: 'corexa', gimnasioId: null, usuarioId, nonce };
}

export function stateNoValido(): ErrorApp {
  return new ErrorApp(
    400,
    CODIGOS_ERROR.SOLICITUD_INVALIDA,
    'La conexión con Mercado Pago no es válida o ya venció. Vuelve a intentarlo.',
  );
}

// ---------------------------------------------------------------------------
// Reglas de acceso
// ---------------------------------------------------------------------------

/** El soporte de COREXA entra como administrador, pero no toca el dinero del gimnasio. */
export async function rechazarSoporte(tx: ClienteTx, usuarioId: string): Promise<void> {
  const usuario = await tx.usuario.findUnique({
    where: { id: usuarioId },
    select: { soporteDeId: true },
  });
  if (usuario === null || usuario.soporteDeId !== null) {
    throw prohibido('El soporte no puede cambiar el cobro en línea del gimnasio.');
  }
}

export function servicioNoDisponible(): ErrorApp {
  return conflicto('El cobro en línea no está disponible por ahora. Intenta más tarde.');
}

/** Falla del proveedor al conectar: el administrador solo necesita saber si reintentar sirve. */
export function errorDeConexion(error: unknown): unknown {
  if (!(error instanceof ErrorProveedorPagos)) return error;
  return error.transitorio
    ? new ErrorApp(
        502,
        CODIGOS_ERROR.ERROR_INTERNO,
        'Mercado Pago no respondió. Intenta de nuevo en unos minutos.',
      )
    : new ErrorApp(
        400,
        CODIGOS_ERROR.SOLICITUD_INVALIDA,
        'Mercado Pago no aceptó la conexión. Vuelve a intentarlo.',
      );
}

// ---------------------------------------------------------------------------
// Estado, conexión, encendido y desconexión
// ---------------------------------------------------------------------------

const MENSAJE_PRIMERO_APAGAR_AUTOMATICO =
  'Primero apaga el cobro automático en Configuración, en la tarjeta Cobro en línea.';

/** El plan trae la función y el servicio está configurado. */
const DISPONIBLE = { incluida: true, disponible: true } as const;

type Cuenta = NonNullable<Awaited<ReturnType<ClienteTx['cuentaCobro']['findFirst']>>>;

/** Lo que tiene una cuenta conectada, sea la de un gimnasio o la de la plataforma. */
export interface DatosDeConexion {
  vendedorId: string;
  accessTokenCifrado: string;
  refreshTokenCifrado: string;
  tokenExpiraEn: Date;
}

type CuentaConectada = Cuenta & DatosDeConexion;

export function estaConectada<
  T extends { [K in keyof DatosDeConexion]: DatosDeConexion[K] | null },
>(cuenta: T | null): cuenta is T & DatosDeConexion {
  return (
    cuenta !== null &&
    cuenta.vendedorId !== null &&
    cuenta.accessTokenCifrado !== null &&
    cuenta.refreshTokenCifrado !== null &&
    cuenta.tokenExpiraEn !== null
  );
}

export async function leerEstadoDeCuenta(
  tx: ClienteTx,
  gimnasioId: string,
  servicio: Pick<EstadoCobroEnLinea, 'incluida' | 'disponible'> = DISPONIBLE,
): Promise<EstadoCobroEnLinea> {
  const cuenta = await tx.cuentaCobro.findUnique({ where: { gimnasioId } });
  const conectada = estaConectada(cuenta);
  return {
    ...servicio,
    conectada,
    encendido: conectada && cuenta.encendido,
    conectadaEn: conectada ? (cuenta.conectadaEn?.toISOString() ?? null) : null,
  };
}

/**
 * El gimnasio del contexto puede cobrar ahora: su plan trae la función y su cuenta está
 * conectada y encendida. Además la instalación necesita proveedor y clave de cifrado; eso lo
 * revisa quien llama.
 */
export async function gimnasioPuedeCobrar(tx: ClienteTx, gimnasioId: string): Promise<boolean> {
  if (!(await funcionesDelGimnasio(tx)).includes('cobro_en_linea')) return false;
  return (await leerEstadoDeCuenta(tx, gimnasioId)).encendido;
}

/**
 * Mientras un socio pueda haber pagado, la cuenta no se quita ni se cambia: ese pago solo se puede
 * consultar con ella. Falla con 409 si algún cobro sin confirmar ya salió a Mercado Pago y todavía
 * está en plazo.
 */
async function exigirSinPagosEnCurso(tx: ClienteTx, gimnasioId: string, ahora: Date) {
  const pendiente = await tx.cobroEnLinea.findFirst({
    where: {
      gimnasioId,
      estado: { in: ['creado', 'rechazado'] },
      urlPago: { not: null },
      expiraEn: { gt: new Date(ahora.getTime() - MS_ESPERA_SIN_PAGO) },
    },
    select: { id: true },
  });
  if (pendiente !== null) {
    throw conflicto('Hay pagos en curso. Apaga el cobro y vuelve a intentarlo en unas horas.');
  }
}

/**
 * Otra cuenta de Mercado Pago no puede reemplazar a la actual mientras haya cobros automáticos que
 * dependen de ella (vivos, inscripciones sin terminar que el socio todavía puede autorizar, o ya
 * cancelados en Corexa pero sin confirmar allá): solo la cuenta que los creó puede leerlos,
 * cobrarlos y cancelarlos, y con otra quedarían cobrando sin que nadie los pueda detener.
 */
async function exigirSinCobrosAutomaticosParaCambiarDeCuenta(tx: ClienteTx): Promise<void> {
  const pendientes =
    (await contarCobrosAutomaticosVivos(tx)) +
    (await contarInscripcionesSinTerminar(tx)) +
    (await contarCancelacionesSinAvisar(tx));
  if (pendientes > 0) {
    throw conflicto(
      'Hay cobros automáticos o inscripciones sin terminar que dependen de la cuenta de Mercado Pago conectada, así que no se puede conectar otra cuenta. Apaga el cobro automático en Configuración y espera a que las cancelaciones lleguen a Mercado Pago, o vuelve a conectar la misma cuenta.',
    );
  }
}

/** Deja anotado el `state` de una conexión en curso (reemplaza al anterior). */
export async function iniciarConexion(
  tx: ClienteTx,
  datos: { gimnasioId: string; usuarioId: string },
  proveedor: ProveedorPagos,
  secreto: string,
  urlRetorno: string,
  ahora: Date,
): Promise<string> {
  const cuenta = await tx.cuentaCobro.findUnique({ where: { gimnasioId: datos.gimnasioId } });
  if (estaConectada(cuenta)) await exigirSinPagosEnCurso(tx, datos.gimnasioId, ahora);
  const { state, hash, expira } = crearState({ ...datos, ambito: 'gimnasio' }, secreto, ahora);
  await tx.cuentaCobro.upsert({
    where: { gimnasioId: datos.gimnasioId },
    create: { gimnasioId: datos.gimnasioId, stateHash: hash, stateExpiraEn: expira },
    update: { stateHash: hash, stateExpiraEn: expira },
  });
  return proveedor.urlAutorizacion(state, urlRetorno);
}

/** Usa el `state`: sirve una sola vez, y solo hasta que vence. */
export async function consumirState(
  tx: ClienteTx,
  datos: Extract<DatosState, { ambito: 'gimnasio' }>,
  ahora: Date,
): Promise<boolean> {
  const { count } = await tx.cuentaCobro.updateMany({
    where: {
      gimnasioId: datos.gimnasioId,
      stateHash: hashDeNonce(datos.nonce),
      stateExpiraEn: { gt: ahora },
    },
    data: { stateHash: null, stateExpiraEn: null },
  });
  return count === 1;
}

/**
 * Guarda los tokens cifrados. Si cambió la cuenta de Mercado Pago, el cobro queda apagado; con
 * pagos en curso o cobros automáticos que dependen de la cuenta anterior no se cambia (se revisa
 * de nuevo aquí: pudo aparecer uno desde que se inició).
 */
export async function guardarConexion(
  tx: ClienteTx,
  datos: { gimnasioId: string; usuarioId: string },
  tokens: TokensCuenta,
  clave: string,
  ahora: Date,
): Promise<void> {
  // La fila existe: la creó `iniciarConexion` y `consumirState` la encontró.
  const anterior = await tx.cuentaCobro.findUniqueOrThrow({
    where: { gimnasioId: datos.gimnasioId },
  });
  const mismaCuenta = estaConectada(anterior) && anterior.vendedorId === tokens.vendedorId;
  if (estaConectada(anterior) && !mismaCuenta) {
    await exigirSinPagosEnCurso(tx, datos.gimnasioId, ahora);
    await exigirSinCobrosAutomaticosParaCambiarDeCuenta(tx);
  }
  await tx.cuentaCobro.update({
    where: { id: anterior.id },
    data: {
      vendedorId: tokens.vendedorId,
      accessTokenCifrado: cifrar(tokens.accessToken, clave),
      refreshTokenCifrado: cifrar(tokens.refreshToken, clave),
      tokenExpiraEn: tokens.expiraEn,
      encendido: mismaCuenta && anterior.encendido,
      // El cobro automático no puede quedar encendido con el cobro en línea apagado (CHECK).
      automaticoEncendido: mismaCuenta && anterior.encendido && anterior.automaticoEncendido,
      conectadaPorId: datos.usuarioId,
      conectadaEn: ahora,
      desconectadaEn: null,
    },
  });
  await registrarAuditoria(tx, {
    gimnasioId: datos.gimnasioId,
    usuarioId: datos.usuarioId,
    accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_CONECTAR,
    entidad: 'cuenta_cobro',
    entidadId: anterior.id,
    datos: { vendedorId: tokens.vendedorId },
  });
}

/** Enciende o apaga el cobro. Solo se enciende con la cuenta conectada. */
export async function cambiarEncendido(
  tx: ClienteTx,
  datos: { gimnasioId: string; usuarioId: string },
  encendido: boolean,
): Promise<void> {
  const cuenta = await tx.cuentaCobro.findUnique({ where: { gimnasioId: datos.gimnasioId } });
  if (encendido && !estaConectada(cuenta)) {
    throw conflicto('Primero conecta tu cuenta de Mercado Pago.');
  }
  // Sin cambios no hay nada que anotar.
  if (cuenta === null || cuenta.encendido === encendido) return;
  if (!encendido && (await hayCobroAutomaticoEnCurso(tx, { conPendientes: false }))) {
    throw conflicto(MENSAJE_PRIMERO_APAGAR_AUTOMATICO);
  }
  // Apagar el cobro apaga también el automático, que no puede seguir encendido sin él: lo que
  // queda a medias (inscripciones sin terminar) se cancela, porque el socio ya no podría pagarlo.
  if (!encendido) await cancelarTodasDelGimnasio(tx, 'gimnasio');
  await tx.cuentaCobro.update({
    where: { id: cuenta.id },
    data: encendido ? { encendido } : { encendido, automaticoEncendido: false },
  });
  await registrarAuditoria(tx, {
    gimnasioId: datos.gimnasioId,
    usuarioId: datos.usuarioId,
    accion: encendido
      ? ACCIONES_AUDITORIA.COBRO_EN_LINEA_ENCENDER
      : ACCIONES_AUDITORIA.COBRO_EN_LINEA_APAGAR,
    entidad: 'cuenta_cobro',
    entidadId: cuenta.id,
  });
}

/** Borra los tokens y apaga el cobro. Con pagos en curso, no. */
export async function desconectarCuenta(
  tx: ClienteTx,
  datos: { gimnasioId: string; usuarioId: string },
  ahora: Date,
): Promise<void> {
  const cuenta = await tx.cuentaCobro.findUnique({ where: { gimnasioId: datos.gimnasioId } });
  if (!estaConectada(cuenta)) return;
  await exigirSinPagosEnCurso(tx, datos.gimnasioId, ahora);
  // Sin la cuenta no se pueden cancelar las suscripciones en Mercado Pago: primero se apaga el
  // cobro automático, que las cancela en Corexa. Lo ya cancelado en Corexa no se mira aquí: la ruta
  // le avisó a Mercado Pago antes de llegar (o no pudo, y la cuenta ya no servía).
  if (await hayCobroAutomaticoEnCurso(tx, { conPendientes: true })) {
    throw conflicto(MENSAJE_PRIMERO_APAGAR_AUTOMATICO);
  }
  await tx.cuentaCobro.update({
    where: { id: cuenta.id },
    data: {
      encendido: false,
      automaticoEncendido: false,
      vendedorId: null,
      accessTokenCifrado: null,
      refreshTokenCifrado: null,
      tokenExpiraEn: null,
      conectadaPorId: null,
      conectadaEn: null,
      desconectadaEn: ahora,
      stateHash: null,
      stateExpiraEn: null,
    },
  });
  await registrarAuditoria(tx, {
    gimnasioId: datos.gimnasioId,
    usuarioId: datos.usuarioId,
    accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_DESCONECTAR,
    entidad: 'cuenta_cobro',
    entidadId: cuenta.id,
    datos: { vendedorId: cuenta.vendedorId },
  });
}

// ---------------------------------------------------------------------------
// Token vigente
// ---------------------------------------------------------------------------

/**
 * El token de la cuenta de Mercado Pago del gimnasio del contexto, listo para usar. Lo renueva si
 * le quedan menos de 7 días. `null` si no hay cuenta conectada o el cobro está apagado
 * (`incluirApagada` lo entrega igual, para confirmar pagos que ya estaban en camino).
 *
 * Abre y confirma su propia transacción antes de devolver, y por eso no se llama dentro de otra:
 * el token nuevo (Mercado Pago puede invalidar el anterior al usarlo), o el apagado y su
 * auditoría, quedan guardados aunque quien llama falle después. Desde una tarea sin usuario se
 * pasa `contextoDeSistema(gimnasioId)`.
 *
 * Si Mercado Pago rechaza la renovación, apaga el cobro, lo audita (una vez por conexión, y otra
 * si lo volvieron a encender) y devuelve `null`. Si falla por algo pasajero (límite de uso,
 * caída), el error sigue de largo y el cobro no se toca.
 */
export async function tokenVigente(
  prisma: ClienteBD,
  contexto: ContextoBD,
  proveedor: ProveedorPagos,
  clave: string,
  opciones: { incluirApagada?: boolean } = {},
): Promise<{ token: string; vendedorId: string } | null> {
  return enContexto(prisma, contexto, (tx) => tokenVigenteEnTx(tx, proveedor, clave, opciones));
}

/** Si ya se anotó un rechazo de la renovación desde que se conectó esta cuenta. */
async function rechazoAnotado(tx: ClienteTx, cuenta: Cuenta): Promise<boolean> {
  const fila = await tx.auditoria.findFirst({
    where: {
      accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_RENOVACION_FALLIDA,
      entidad: 'cuenta_cobro',
      entidadId: cuenta.id,
      ...(cuenta.conectadaEn === null ? {} : { creadoEn: { gte: cuenta.conectadaEn } }),
    },
    select: { id: true },
  });
  return fila !== null;
}

async function tokenVigenteEnTx(
  tx: ClienteTx,
  proveedor: ProveedorPagos,
  clave: string,
  opciones: { incluirApagada?: boolean },
): Promise<{ token: string; vendedorId: string } | null> {
  const utilizable = (cuenta: Cuenta | null): cuenta is CuentaConectada =>
    estaConectada(cuenta) && (cuenta.encendido || opciones.incluirApagada === true);

  // La seguridad por filas deja ver solo la cuenta del gimnasio del contexto.
  let cuenta = await tx.cuentaCobro.findFirst();
  if (!utilizable(cuenta)) return null;
  const limite = Date.now() + MS_ANTES_DE_RENOVAR;
  if (cuenta.tokenExpiraEn.getTime() >= limite) {
    return { token: descifrar(cuenta.accessTokenCifrado, clave), vendedorId: cuenta.vendedorId };
  }

  // Un solo renovador a la vez: Mercado Pago puede invalidar el refresh token tras usarlo.
  await tx.$queryRaw`SELECT 1 FROM cuentas_cobro WHERE id = ${cuenta.id}::uuid FOR UPDATE`;
  cuenta = await tx.cuentaCobro.findUnique({ where: { id: cuenta.id } });
  if (!utilizable(cuenta)) return null;
  if (cuenta.tokenExpiraEn.getTime() >= limite) {
    return { token: descifrar(cuenta.accessTokenCifrado, clave), vendedorId: cuenta.vendedorId };
  }

  let nuevos: TokensCuenta;
  try {
    nuevos = await proveedor.renovar(descifrar(cuenta.refreshTokenCifrado, clave));
  } catch (error) {
    if (!(error instanceof ErrorProveedorPagos) || error.transitorio) throw error;
    await tx.cuentaCobro.update({
      where: { id: cuenta.id },
      data: { encendido: false, automaticoEncendido: false },
    });
    // Los reintentos de una cuenta ya apagada no repiten la fila.
    if (cuenta.encendido || !(await rechazoAnotado(tx, cuenta))) {
      await registrarAuditoria(tx, {
        gimnasioId: cuenta.gimnasioId,
        usuarioId: null,
        accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_RENOVACION_FALLIDA,
        entidad: 'cuenta_cobro',
        entidadId: cuenta.id,
        datos: { vendedorId: cuenta.vendedorId },
      });
    }
    return null;
  }

  await tx.cuentaCobro.update({
    where: { id: cuenta.id },
    data: {
      accessTokenCifrado: cifrar(nuevos.accessToken, clave),
      refreshTokenCifrado: cifrar(nuevos.refreshToken, clave),
      tokenExpiraEn: nuevos.expiraEn,
    },
  });
  return { token: nuevos.accessToken, vendedorId: cuenta.vendedorId };
}

// ---------------------------------------------------------------------------
// Cobro automático
// ---------------------------------------------------------------------------

/**
 * El gimnasio del contexto ofrece el cobro automático ahora: su plan trae `cobro_automatico`, puede
 * cobrar en línea (función, cuenta conectada y encendida) y tiene encendido el interruptor propio.
 */
export async function gimnasioPuedeCobrarAutomatico(
  tx: ClienteTx,
  gimnasioId: string,
): Promise<boolean> {
  if (!(await funcionesDelGimnasio(tx)).includes('cobro_automatico')) return false;
  if (!(await gimnasioPuedeCobrar(tx, gimnasioId))) return false;
  const cuenta = await tx.cuentaCobro.findUnique({
    where: { gimnasioId },
    select: { automaticoEncendido: true },
  });
  return cuenta?.automaticoEncendido === true;
}

/**
 * ¿Corexa puede hablar hoy con Mercado Pago en nombre del gimnasio del contexto? Sin llamar a
 * Mercado Pago: la cuenta tiene que seguir conectada y su token servir. Con el cobro en línea
 * apagado el token se usa igual (cancelar no depende del interruptor), salvo que ya esté por
 * vencer: entonces hay que renovarlo, y apagado puede ser justo porque Mercado Pago rechazó la
 * renovación. Es una estimación para decirle la verdad a quien cancela: si falla, la cancelación
 * queda guardada y se reintenta.
 */
export async function cuentaAlcanzaMercadoPago(
  tx: ClienteTx,
  ahora: Date = new Date(),
): Promise<boolean> {
  const cuenta = await tx.cuentaCobro.findFirst();
  if (!estaConectada(cuenta)) return false;
  if (cuenta.encendido) return true;
  return cuenta.tokenExpiraEn.getTime() >= ahora.getTime() + MS_ANTES_DE_RENOVAR;
}

/**
 * El interruptor del cobro automático como lo ve el administrador: si el plan lo incluye y si está
 * encendido (un interruptor que quedó encendido sin la función en el plan no cuenta), y cuántos
 * cobros automáticos siguen en curso aunque el interruptor esté apagado o no se vea, y qué impide
 * desconectar la cuenta (`sinTerminar`).
 */
export async function leerEstadoAutomatico(
  tx: ClienteTx,
  gimnasioId: string,
): Promise<EstadoCobroAutomatico> {
  const incluida = (await funcionesDelGimnasio(tx)).includes('cobro_automatico');
  const cuenta = await tx.cuentaCobro.findUnique({
    where: { gimnasioId },
    select: { automaticoEncendido: true },
  });
  return {
    incluida,
    encendido: incluida && cuenta?.automaticoEncendido === true,
    vivos: await contarCobrosAutomaticosVivos(tx),
    sinTerminar: await contarInscripcionesSinTerminar(tx),
    llegaAMercadoPago: await cuentaAlcanzaMercadoPago(tx),
  };
}

/**
 * Enciende o apaga el cobro automático. Solo se enciende con el cobro en línea encendido y con la
 * función en el plan. Apagarlo cancela las suscripciones que ya existen (quien llama las sincroniza después).
 */
export async function cambiarAutomaticoEncendido(
  tx: ClienteTx,
  datos: { gimnasioId: string; usuarioId: string },
  encendido: boolean,
): Promise<void> {
  const cuenta = await tx.cuentaCobro.findUnique({ where: { gimnasioId: datos.gimnasioId } });
  if (encendido) {
    if (!estaConectada(cuenta) || !cuenta.encendido) {
      throw conflicto('Primero enciende el cobro en línea para poder ofrecer el cobro automático.');
    }
    if (!(await funcionesDelGimnasio(tx)).includes('cobro_automatico')) {
      throw conflicto('Tu plan no incluye el cobro automático.');
    }
  }
  // Apagarlo cancela todas las suscripciones: nadie sigue pagando algo que el gimnasio ya no ofrece.
  // Va antes de mirar si hubo cambio: si la renovación del token falló, el interruptor ya quedó
  // apagado pero las suscripciones siguen activas, y el gimnasio tiene que poder cancelarlas.
  if (!encendido) await cancelarTodasDelGimnasio(tx, 'gimnasio');
  // Sin cambios no hay nada que anotar.
  if (cuenta === null || cuenta.automaticoEncendido === encendido) return;
  await tx.cuentaCobro.update({
    where: { id: cuenta.id },
    data: { automaticoEncendido: encendido },
  });
  await registrarAuditoria(tx, {
    gimnasioId: datos.gimnasioId,
    usuarioId: datos.usuarioId,
    accion: encendido
      ? ACCIONES_AUDITORIA.COBRO_AUTOMATICO_ENCENDER
      : ACCIONES_AUDITORIA.COBRO_AUTOMATICO_APAGAR,
    entidad: 'cuenta_cobro',
    entidadId: cuenta.id,
  });
}
