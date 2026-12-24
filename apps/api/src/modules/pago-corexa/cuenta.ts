import { ACCIONES_AUDITORIA, type AccionAuditoria, type EstadoCuentaCorexa } from '@corexa/shared';
import type { Config } from '../../config/env.js';
import { cifrar, descifrar } from '../../lib/cifrado.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { conflicto } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { crearState, hashDeNonce, type DatosState } from '../cobro-en-linea/cuenta.js';
import {
  ErrorProveedorPagos,
  type ProveedorPagos,
  type TokensCuenta,
} from '../cobro-en-linea/proveedor.js';
import { contextoDeCorexa } from './contexto.js';

/**
 * La cuenta de Mercado Pago donde COREXA recibe las mensualidades: una sola para toda la
 * plataforma (fila `id = 1`, que no existe hasta la primera conexión). Los tokens se guardan
 * cifrados y no salen nunca de aquí: ni en respuestas, ni en registros, ni en auditoría. La
 * auditoría es de la plataforma (sin gimnasio).
 */

const ID_CUENTA = 1;
/** Se renueva el token cuando le quedan menos días que estos. */
const DIAS_ANTES_DE_RENOVAR = 7;
const MS_POR_DIA = 24 * 60 * 60_000;

export interface DependenciasPagoCorexa {
  prisma: ClienteBD;
  proveedor: ProveedorPagos;
  config: Config;
  ahora: Date;
}

type Cuenta = NonNullable<Awaited<ReturnType<ClienteTx['cuentaCorexa']['findUnique']>>>;

interface CuentaConectada extends Cuenta {
  vendedorId: string;
  accessTokenCifrado: string;
  refreshTokenCifrado: string;
  tokenExpiraEn: Date;
}

function estaConectada(cuenta: Cuenta | null): cuenta is CuentaConectada {
  return (
    cuenta !== null &&
    cuenta.vendedorId !== null &&
    cuenta.accessTokenCifrado !== null &&
    cuenta.refreshTokenCifrado !== null &&
    cuenta.tokenExpiraEn !== null
  );
}

const leerCuenta = (tx: ClienteTx) => tx.cuentaCorexa.findUnique({ where: { id: ID_CUENTA } });

/** Cobros de cualquier gimnasio que todavía no tienen resultado. */
const contarCobrosEnCurso = (tx: ClienteTx) =>
  tx.cobroCorexa.count({ where: { estado: 'creado' } });

async function auditar(
  tx: ClienteTx,
  usuarioId: string | null,
  accion: AccionAuditoria,
  datos?: { motivo: string },
): Promise<void> {
  await registrarAuditoria(tx, {
    gimnasioId: null,
    usuarioId,
    accion,
    entidad: 'cuenta_corexa',
    ...(datos === undefined ? {} : { datos }),
  });
}

/**
 * Mientras un gimnasio pueda haber pagado, la cuenta no se quita ni se cambia: ese pago solo se
 * puede consultar con ella.
 */
async function exigirSinPagosEnCurso(tx: ClienteTx): Promise<void> {
  if ((await contarCobrosEnCurso(tx)) > 0) {
    throw conflicto('Hay pagos en curso. Intenta de nuevo más tarde.');
  }
}

export async function leerEstadoDeCuentaCorexa(
  tx: ClienteTx,
  disponible: boolean,
): Promise<EstadoCuentaCorexa> {
  const cuenta = await leerCuenta(tx);
  const conectada = estaConectada(cuenta);
  return {
    disponible,
    conectada,
    encendido: conectada && cuenta.encendido,
    debeReconectar: conectada && cuenta.renovacionFallidaEn !== null,
    enCurso: await contarCobrosEnCurso(tx),
  };
}

/** Los gimnasios pueden pagar ahora: cuenta conectada y encendida. Requiere el contexto corexa. */
export async function pagoCorexaEncendido(tx: ClienteTx): Promise<boolean> {
  const cuenta = await leerCuenta(tx);
  return estaConectada(cuenta) && cuenta.encendido;
}

/**
 * Deja anotado el `state` de una conexión en curso (reemplaza al anterior). Con pagos en curso se
 * permite iniciar, porque volver a conectar la misma cuenta es válido: se revisa a la vuelta.
 */
export async function iniciarConexionCorexa(
  tx: ClienteTx,
  usuarioId: string,
  proveedor: ProveedorPagos,
  secreto: string,
  urlRetorno: string,
  ahora: Date,
): Promise<string> {
  const { state, hash, expira } = crearState(
    { ambito: 'corexa', gimnasioId: null, usuarioId },
    secreto,
    ahora,
  );
  const conexion = { stateHash: hash, stateExpiraEn: expira };
  await tx.cuentaCorexa.upsert({
    where: { id: ID_CUENTA },
    create: { id: ID_CUENTA, ...conexion },
    update: conexion,
  });
  return proveedor.urlAutorizacion(state, urlRetorno);
}

/** Usa el `state`: sirve una sola vez, y solo hasta que vence. */
export async function consumirStateCorexa(
  tx: ClienteTx,
  datos: Extract<DatosState, { ambito: 'corexa' }>,
  ahora: Date,
): Promise<boolean> {
  const { count } = await tx.cuentaCorexa.updateMany({
    where: {
      id: ID_CUENTA,
      stateHash: hashDeNonce(datos.nonce),
      stateExpiraEn: { gt: ahora },
    },
    data: { stateHash: null, stateExpiraEn: null },
  });
  return count === 1;
}

/**
 * Guarda los tokens cifrados. Si cambió la cuenta de Mercado Pago, los pagos quedan apagados; con
 * pagos en curso no se cambia.
 */
export async function guardarConexionCorexa(
  tx: ClienteTx,
  usuarioId: string,
  tokens: TokensCuenta,
  clave: string,
  ahora: Date,
): Promise<void> {
  // La fila existe: la creó `iniciarConexionCorexa` y `consumirStateCorexa` la encontró.
  const anterior = await tx.cuentaCorexa.findUniqueOrThrow({ where: { id: ID_CUENTA } });
  const mismaCuenta = estaConectada(anterior) && anterior.vendedorId === tokens.vendedorId;
  if (estaConectada(anterior) && !mismaCuenta) await exigirSinPagosEnCurso(tx);
  await tx.cuentaCorexa.update({
    where: { id: ID_CUENTA },
    data: {
      vendedorId: tokens.vendedorId,
      accessTokenCifrado: cifrar(tokens.accessToken, clave),
      refreshTokenCifrado: cifrar(tokens.refreshToken, clave),
      tokenExpiraEn: tokens.expiraEn,
      encendido: mismaCuenta && anterior.encendido,
      renovacionFallidaEn: null,
      conectadaPorId: usuarioId,
      conectadaEn: ahora,
    },
  });
  await auditar(tx, usuarioId, ACCIONES_AUDITORIA.PAGO_COREXA_CONECTAR);
}

/** Enciende o apaga los pagos. Solo se enciende con la cuenta conectada y sirviendo. */
export async function cambiarEncendidoCorexa(
  tx: ClienteTx,
  usuarioId: string,
  encendido: boolean,
): Promise<void> {
  const cuenta = await leerCuenta(tx);
  if (encendido) {
    if (!estaConectada(cuenta)) throw conflicto('Primero conecta tu cuenta de Mercado Pago.');
    if (cuenta.renovacionFallidaEn !== null) {
      throw conflicto('Vuelve a conectar tu cuenta de Mercado Pago antes de encender los pagos.');
    }
  }
  // Sin cambios no hay nada que anotar.
  if (cuenta === null || cuenta.encendido === encendido) return;
  await tx.cuentaCorexa.update({ where: { id: ID_CUENTA }, data: { encendido } });
  await auditar(
    tx,
    usuarioId,
    encendido ? ACCIONES_AUDITORIA.PAGO_COREXA_ENCENDER : ACCIONES_AUDITORIA.PAGO_COREXA_APAGAR,
  );
}

/** Borra los tokens y apaga los pagos. Con pagos en curso, no. */
export async function desconectarCuentaCorexa(tx: ClienteTx, usuarioId: string): Promise<void> {
  if (!estaConectada(await leerCuenta(tx))) return;
  await exigirSinPagosEnCurso(tx);
  await tx.cuentaCorexa.update({
    where: { id: ID_CUENTA },
    data: {
      encendido: false,
      vendedorId: null,
      accessTokenCifrado: null,
      refreshTokenCifrado: null,
      tokenExpiraEn: null,
      renovacionFallidaEn: null,
      conectadaPorId: null,
      conectadaEn: null,
      stateHash: null,
      stateExpiraEn: null,
    },
  });
  await auditar(tx, usuarioId, ACCIONES_AUDITORIA.PAGO_COREXA_DESCONECTAR);
}

/**
 * El token de la cuenta de la plataforma, listo para usar; se entrega aunque los pagos estén
 * apagados, para confirmar los que ya estaban en camino (quien cobra revisa antes
 * `pagoCorexaEncendido`). `null` si no hay cuenta, falta la clave de cifrado o hay que volver a
 * conectarla.
 *
 * Abre y confirma su propia transacción, así que no se llama dentro de otra. Como `tokenVigente`
 * del cobro a socios, renueva si quedan menos de 7 días, con la fila bloqueada: la llamada a
 * Mercado Pago va dentro de la transacción para que haya un solo renovador (puede invalidar el
 * refresh token al usarlo). Si la rechaza, apaga los pagos, lo anota y devuelve `null`; si la
 * falla es pasajera, el error sigue de largo y no cambia nada.
 */
export async function tokenCorexa(
  deps: DependenciasPagoCorexa,
): Promise<{ token: string; vendedorId: string } | null> {
  const clave = deps.config.MP_CLAVE_CIFRADO;
  if (clave === undefined) return null;
  return enContexto(deps.prisma, contextoDeCorexa(null), (tx) =>
    tokenCorexaEnTx(tx, deps.proveedor, clave, deps.ahora),
  );
}

async function tokenCorexaEnTx(
  tx: ClienteTx,
  proveedor: ProveedorPagos,
  clave: string,
  ahora: Date,
): Promise<{ token: string; vendedorId: string } | null> {
  const utilizable = (cuenta: Cuenta | null): cuenta is CuentaConectada =>
    estaConectada(cuenta) && cuenta.renovacionFallidaEn === null;
  const limite = ahora.getTime() + DIAS_ANTES_DE_RENOVAR * MS_POR_DIA;
  const entregar = (cuenta: CuentaConectada) => ({
    token: descifrar(cuenta.accessTokenCifrado, clave),
    vendedorId: cuenta.vendedorId,
  });

  let cuenta = await leerCuenta(tx);
  if (!utilizable(cuenta)) return null;
  if (cuenta.tokenExpiraEn.getTime() >= limite) return entregar(cuenta);

  await tx.$queryRaw`SELECT 1 FROM cuenta_corexa WHERE id = ${ID_CUENTA} FOR UPDATE`;
  cuenta = await leerCuenta(tx);
  if (!utilizable(cuenta)) return null;
  if (cuenta.tokenExpiraEn.getTime() >= limite) return entregar(cuenta);

  let nuevos: TokensCuenta;
  try {
    nuevos = await proveedor.renovar(descifrar(cuenta.refreshTokenCifrado, clave));
  } catch (error) {
    if (!(error instanceof ErrorProveedorPagos) || error.transitorio) throw error;
    await tx.cuentaCorexa.update({
      where: { id: ID_CUENTA },
      data: { encendido: false, renovacionFallidaEn: ahora },
    });
    await auditar(tx, null, ACCIONES_AUDITORIA.PAGO_COREXA_APAGAR, {
      motivo: 'renovacion_fallida',
    });
    return null;
  }

  await tx.cuentaCorexa.update({
    where: { id: ID_CUENTA },
    data: {
      accessTokenCifrado: cifrar(nuevos.accessToken, clave),
      refreshTokenCifrado: cifrar(nuevos.refreshToken, clave),
      tokenExpiraEn: nuevos.expiraEn,
    },
  });
  return { token: nuevos.accessToken, vendedorId: cuenta.vendedorId };
}
