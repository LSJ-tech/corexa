import { ACCIONES_AUDITORIA, type AccionAuditoria, type EstadoCuentaCorexa } from '@corexa/shared';
import type { Config } from '../../config/env.js';
import { cifrar, descifrar } from '../../lib/cifrado.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { conflicto } from '../../lib/errores.js';
import { crearState, hashDeNonce, type DatosState } from '../../lib/state-conexion.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { MS_ESPERA_SIN_PAGO } from '../cobro-en-linea/cobros.js';
import {
  estaConectada,
  MS_ANTES_DE_RENOVAR,
  type DatosDeConexion,
} from '../cobro-en-linea/cuenta.js';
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

export interface DependenciasPagoCorexa {
  prisma: ClienteBD;
  proveedor: ProveedorPagos;
  config: Pick<Config, 'MP_CLAVE_CIFRADO'>;
  ahora: Date;
}

type Cuenta = NonNullable<Awaited<ReturnType<ClienteTx['cuentaCorexa']['findUnique']>>>;

type CuentaConectada = Cuenta & DatosDeConexion;

const leerCuenta = (tx: ClienteTx) => tx.cuentaCorexa.findUnique({ where: { id: ID_CUENTA } });

/**
 * Toma la fila de la cuenta hasta que termine la transacción. Quien la cambia la pide para sí
 * (`UPDATE`); quien crea un cobro la comparte (`SHARE`). Sin fila no hay nada que tomar.
 */
async function bloquearCuenta(tx: ClienteTx, para: 'UPDATE' | 'SHARE'): Promise<void> {
  if (para === 'UPDATE') {
    await tx.$queryRaw`SELECT 1 FROM cuenta_corexa WHERE id = ${ID_CUENTA} FOR UPDATE`;
  } else {
    await tx.$queryRaw`SELECT 1 FROM cuenta_corexa WHERE id = ${ID_CUENTA} FOR SHARE`;
  }
}

/**
 * Cobros de cualquier gimnasio que todavía se pueden pagar o esperan resultado: los creados y los
 * rechazados en plazo, porque su enlace se puede pagar con otra tarjeta. Un creado que venció sin
 * dirección de pago no cuenta: nadie pudo pagarlo. Si no se pudo renovar el acceso, los creados
 * tampoco cuentan pasado el plazo: no se pueden consultar, y el superadmin tiene que poder salir
 * de ese estado.
 */
async function contarCobrosEnCurso(tx: ClienteTx, ahora: Date): Promise<number> {
  const enPlazo = { expiraEn: { gt: new Date(ahora.getTime() - MS_ESPERA_SIN_PAGO) } };
  const sinRenovar = ((await leerCuenta(tx))?.renovacionFallidaEn ?? null) !== null;
  return tx.cobroCorexa.count({
    where: {
      OR: [
        {
          estado: 'creado',
          AND: [
            { OR: [{ urlPago: { not: null } }, { expiraEn: { gt: ahora } }] },
            ...(sinRenovar ? [enPlazo] : []),
          ],
        },
        { estado: 'rechazado', ...enPlazo },
      ],
    },
  });
}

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
async function exigirSinPagosEnCurso(tx: ClienteTx, ahora: Date): Promise<void> {
  if ((await contarCobrosEnCurso(tx, ahora)) > 0) {
    throw conflicto('Hay pagos en curso. Intenta de nuevo más tarde.');
  }
}

export async function leerEstadoDeCuentaCorexa(
  tx: ClienteTx,
  disponible: boolean,
  ahora: Date,
): Promise<EstadoCuentaCorexa> {
  const cuenta = await leerCuenta(tx);
  const conectada = estaConectada(cuenta);
  return {
    disponible,
    conectada,
    encendido: conectada && cuenta.encendido,
    debeReconectar: conectada && cuenta.renovacionFallidaEn !== null,
    enCurso: await contarCobrosEnCurso(tx, ahora),
  };
}

/** Hay una cuenta conectada, sirva o no ahora su acceso. Requiere el contexto corexa. */
export async function cuentaCorexaConectada(tx: ClienteTx): Promise<boolean> {
  return estaConectada(await leerCuenta(tx));
}

/** Los gimnasios pueden pagar ahora: cuenta conectada y encendida. Requiere el contexto corexa. */
export async function pagoCorexaEncendido(tx: ClienteTx): Promise<boolean> {
  const cuenta = await leerCuenta(tx);
  return estaConectada(cuenta) && cuenta.encendido;
}

/**
 * `pagoCorexaEncendido` para quien va a crear un cobro, en la misma transacción que lo crea:
 * retiene la cuenta, así no se desconecta ni se cambia sin ver ese cobro. No llamar a
 * `tokenCorexa` mientras tanto: si tiene que renovar, esperaría a esta misma transacción.
 */
export async function bloquearCuentaParaCobrar(tx: ClienteTx): Promise<boolean> {
  await bloquearCuenta(tx, 'SHARE');
  return pagoCorexaEncendido(tx);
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
  await bloquearCuenta(tx, 'UPDATE');
  // La fila existe: la creó `iniciarConexionCorexa` y `consumirStateCorexa` la encontró.
  const anterior = await tx.cuentaCorexa.findUniqueOrThrow({ where: { id: ID_CUENTA } });
  const mismaCuenta = estaConectada(anterior) && anterior.vendedorId === tokens.vendedorId;
  if (estaConectada(anterior) && !mismaCuenta) await exigirSinPagosEnCurso(tx, ahora);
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
  await bloquearCuenta(tx, 'UPDATE');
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
export async function desconectarCuentaCorexa(
  tx: ClienteTx,
  usuarioId: string,
  ahora: Date,
): Promise<void> {
  await bloquearCuenta(tx, 'UPDATE');
  if (!estaConectada(await leerCuenta(tx))) return;
  await exigirSinPagosEnCurso(tx, ahora);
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
  const limite = ahora.getTime() + MS_ANTES_DE_RENOVAR;
  const entregar = (cuenta: CuentaConectada) => ({
    token: descifrar(cuenta.accessTokenCifrado, clave),
    vendedorId: cuenta.vendedorId,
  });

  let cuenta = await leerCuenta(tx);
  if (!utilizable(cuenta)) return null;
  if (cuenta.tokenExpiraEn.getTime() >= limite) return entregar(cuenta);

  await bloquearCuenta(tx, 'UPDATE');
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
