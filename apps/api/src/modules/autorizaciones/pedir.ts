import { randomBytes } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  DIAS_ENLACE_AUTORIZACION,
  MENSAJE_CORREO_DEL_ADULTO_EN_RECEPCION,
  type DatosEnviarAutorizacion,
  type Relacion,
} from '@corexa/shared';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion } from '../../lib/errores.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { tomarEnvio } from '../datos-socio/tomar-envio.js';
import { codigoDeEnvio } from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { correoDePeticion } from './correos.js';
import type { LimiteDeCorreos } from './limites.js';

const MENSAJE_SIN_PETICION = 'Este envío no necesita autorización.';
const MENSAJE_RESPONDIDA = 'Su mamá, papá o tutor ya respondió.';

export interface CorreosDeAutorizacion {
  prisma: ClienteBD;
  canales: Canales;
  config: Pick<Config, 'APP_URL'>;
  limite: LimiteDeCorreos;
}

/** Una petición recién guardada, cuyo correo todavía no sale. */
export interface PeticionPorEnviar {
  gimnasioId: string;
  gimnasio: string;
  autorizacionId: string;
  codigo: string;
  correo: string;
  expiraEn: Date;
}

const plazoDesde = (ahora: Date) =>
  new Date(ahora.getTime() + DIAS_ENLACE_AUTORIZACION * 24 * 60 * 60_000);

/**
 * La petición al adulto de un envío: la anterior deja de valer y, si el envío es de un menor, nace
 * una nueva. Se llama con el gimnasio bloqueado, en la transacción que guarda el envío.
 */
export async function reemplazarPeticion(
  tx: ClienteTx,
  p: {
    gimnasioId: string;
    gimnasio: string;
    envioId: string;
    adulto: { nombre: string; relacion: Relacion; correo: string } | null;
    menorCorreo: string | null;
    ahora: Date;
  },
): Promise<PeticionPorEnviar | null> {
  const { gimnasioId, gimnasio, envioId, adulto, menorCorreo, ahora } = p;
  await tx.autorizacion.deleteMany({ where: { envioId } });
  if (adulto === null) return null;
  const creada = await tx.autorizacion.create({
    data: {
      gimnasioId,
      envioId,
      adultoNombre: adulto.nombre,
      adultoCorreo: adulto.correo,
      menorCorreo,
      relacion: adulto.relacion,
      expiraEn: plazoDesde(ahora),
      creadoEn: ahora,
    },
  });
  await registrarAuditoria(tx, {
    gimnasioId,
    usuarioId: null,
    accion: ACCIONES_AUDITORIA.AUTORIZACION_PEDIR,
    entidad: 'autorizacion',
    entidadId: creada.id,
    datos: { envioId },
  });
  return {
    gimnasioId,
    gimnasio,
    autorizacionId: creada.id,
    codigo: creada.codigo,
    correo: adulto.correo,
    expiraEn: creada.expiraEn,
  };
}

/** La petición de un envío que todavía espera respuesta; 409 si no hay o ya la tiene. */
export async function peticionSinResponder(tx: ClienteTx, envioId: string) {
  const peticion = await tx.autorizacion.findUnique({ where: { envioId } });
  if (peticion === null) throw conflicto(MENSAJE_SIN_PETICION);
  if (peticion.estado !== 'pendiente') throw conflicto(MENSAJE_RESPONDIDA);
  return peticion;
}

/** Lo que escribe recepción como correo del adulto no puede ser el del menor. */
export function exigirCorreoDelAdulto(correo: string, menorCorreo: string | null): void {
  if (correo === menorCorreo) {
    throw errorDeValidacion([{ campo: 'correo', mensaje: MENSAJE_CORREO_DEL_ADULTO_EN_RECEPCION }]);
  }
}

/** "Enviar de nuevo": enlace, plazo y contador nuevos, al correo que confirma recepción. */
export async function renovarPeticion(
  tx: ClienteTx,
  quien: { gimnasioId: string; usuarioId: string },
  envioId: string,
  { veces, correo }: DatosEnviarAutorizacion,
  ahora: Date,
): Promise<PeticionPorEnviar> {
  const { gimnasioId } = quien;
  await tomarEnvio(tx, gimnasioId, envioId, veces);
  const { id, menorCorreo } = await peticionSinResponder(tx, envioId);
  exigirCorreoDelAdulto(correo, menorCorreo);
  const renovada = await tx.autorizacion.update({
    where: { id },
    data: {
      codigo: randomBytes(16).toString('base64url'),
      adultoCorreo: correo,
      expiraEn: plazoDesde(ahora),
      rutEquivocados: 0,
      correoEnviadoEn: null,
    },
  });
  await registrarAuditoria(tx, {
    ...quien,
    accion: ACCIONES_AUDITORIA.AUTORIZACION_ENVIAR,
    entidad: 'autorizacion',
    entidadId: id,
    datos: { envioId },
  });
  const { nombre } = await tx.gimnasio.findUniqueOrThrow({
    where: { id: gimnasioId },
    select: { nombre: true },
  });
  return {
    gimnasioId,
    gimnasio: nombre,
    autorizacionId: id,
    codigo: renovada.codigo,
    correo,
    expiraEn: renovada.expiraEn,
  };
}

/**
 * Manda el correo, ya confirmada la petición, y anota que salió solo si el enlace sigue siendo el
 * mismo. No lanza por el envío: si no sale, recepción lo ve y puede repetirlo.
 */
export async function enviarPeticion(
  { prisma, canales, config, limite }: CorreosDeAutorizacion,
  peticion: PeticionPorEnviar,
  alFallar: (motivo: string) => void,
): Promise<void> {
  const { gimnasioId, gimnasio, autorizacionId, codigo, correo, expiraEn } = peticion;
  if (!canales.correoPermitido(correo)) return;
  if (!limite(gimnasioId, correo, Date.now())) {
    alFallar('limite');
    return;
  }
  try {
    const resultado = await canales.correo.enviarCorreo(
      correoDePeticion({
        destino: correo,
        gimnasio,
        pagina: `${config.APP_URL}/firmar/${codigo}`,
        claveIdempotencia: `autorizacion:${autorizacionId}:${String(expiraEn.getTime())}`,
      }),
    );
    if (!resultado.ok) {
      alFallar(codigoDeEnvio(resultado));
      return;
    }
    await enContexto(prisma, contextoDeSistema(gimnasioId), (tx) =>
      tx.autorizacion.updateMany({
        where: { id: autorizacionId, codigo },
        data: { correoEnviadoEn: new Date() },
      }),
    );
  } catch (error) {
    alFallar(tipoDeError(error));
  }
}
