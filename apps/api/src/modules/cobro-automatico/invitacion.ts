import {
  ACCIONES_AUDITORIA,
  hoyEnChile,
  type FechaISO,
  type ResultadoInvitacion,
} from '@corexa/shared';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { noEncontrado } from '../../lib/errores.js';
import { bajaDeCorreo } from '../avisos-correo/enlace.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { gimnasioPuedeCobrarAutomatico } from '../cobro-en-linea/cuenta.js';
import { enlaceDeSocio, turnoDelSocio, urlDePago } from '../cobro-en-linea/enlaces.js';
import type { CorreoSimple } from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { correoInvitacion } from './correos.js';
import { opcionAutomatica } from './inscripcion.js';

/**
 * La invitación al cobro automático que recepción manda por correo: lleva al socio a su página de
 * pago (`/pagar/<código>`), donde él mismo autoriza en Mercado Pago. Mandarla no cobra nada ni es su
 * consentimiento para cobrarle; solo exige el consentimiento de correo (Ley 21.719) y una dirección.
 *
 * Una por socio y por día de Chile. El límite sale de la auditoría `cobro_automatico.invitar`: antes
 * de escribirle, y con el socio bloqueado, se anota una fila `reservada`; si el correo no sale, otra
 * `fallida` la compensa y el día no se da por usado. Así dos envíos a la vez no mandan dos correos, y
 * no hace falta una tabla ni una migración. Las filas llevan solo el resultado: nunca el correo.
 *
 * El correo se manda fuera de toda transacción y nunca lanza: un proveedor caído es `fallida`.
 */

export interface DependenciasInvitacion {
  prisma: ClienteBD;
  canales: Pick<Canales, 'correo' | 'correoPermitido'>;
  config: Pick<Config, 'APP_URL' | 'API_URL' | 'MP_CLAVE_CIFRADO'>;
  /** Si hay servicio de pagos (con `PAGOS_MODO=apagado` la página de pago no cobra nada). */
  hayServicioDePagos: boolean;
  ahora?: Date;
  /** Para anotar el tipo de una falla (nunca su contenido). */
  alFallar?: (error: unknown) => void;
}

const RESERVADA = 'reservada';
const FALLIDA = 'fallida';

type Revisada =
  | { resultado: Exclude<ResultadoInvitacion, 'enviada' | 'fallida'> }
  | { reserva: { correo: CorreoSimple } };

/** Cuántas invitaciones salen hoy (de Chile) para el socio: las reservadas menos las fallidas. */
async function enviadasHoy(tx: ClienteTx, socioId: string, hoy: FechaISO): Promise<number> {
  const filas = await tx.$queryRaw<{ resultado: string; total: number }[]>`
    SELECT datos->>'resultado' AS "resultado", count(*)::int AS "total"
    FROM auditoria
    WHERE accion = ${ACCIONES_AUDITORIA.COBRO_AUTOMATICO_INVITAR}
      AND entidad = 'socio'
      AND entidad_id = ${socioId}::uuid
      AND (creado_en AT TIME ZONE 'America/Santiago')::date = ${hoy}::date
    GROUP BY 1`;
  const total = (resultado: string) => filas.find((f) => f.resultado === resultado)?.total ?? 0;
  return total(RESERVADA) - total(FALLIDA);
}

async function auditar(
  tx: ClienteTx,
  p: { gimnasioId: string; usuarioId: string | null; socioId: string; resultado: string },
): Promise<void> {
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_INVITAR,
    entidad: 'socio',
    entidadId: p.socioId,
    // El correo del socio no va a la auditoría.
    datos: { resultado: p.resultado },
  });
}

/**
 * Revisa que la invitación corresponda y, si sí, deja reservado el día y arma el correo. Todo en
 * una transacción con el socio bloqueado: no se manda nada desde aquí.
 */
async function revisarYReservar(
  deps: DependenciasInvitacion,
  tx: ClienteTx,
  p: { gimnasioId: string; socioId: string; usuarioId: string | null; ahora: Date },
): Promise<Revisada> {
  await turnoDelSocio(tx, p.socioId);
  // RLS esconde a los socios de otros gimnasios: para ellos es un 404.
  const socio = await tx.socio.findUnique({
    where: { id: p.socioId, eliminadoEn: null },
    select: { nombre: true, email: true, aceptaCorreo: true, codigoAvisos: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');

  if (!deps.hayServicioDePagos || deps.config.MP_CLAVE_CIFRADO === undefined) {
    return { resultado: 'no_disponible' };
  }
  if (!(await gimnasioPuedeCobrarAutomatico(tx, p.gimnasioId)))
    return { resultado: 'no_disponible' };
  const opcion = await opcionAutomatica(tx, p.socioId, p.ahora);
  if (opcion?.tipo !== 'disponible') return { resultado: 'no_disponible' };

  const destino = socio.email?.trim() ?? '';
  if (!socio.aceptaCorreo || destino === '') return { resultado: 'sin_correo' };
  const hoy = hoyEnChile(p.ahora);
  if ((await enviadasHoy(tx, p.socioId, hoy)) > 0) return { resultado: 'ya_enviada_hoy' };

  const enlace = await enlaceDeSocio(tx, {
    gimnasioId: p.gimnasioId,
    socioId: p.socioId,
    usuarioId: p.usuarioId,
  });
  const gimnasio = await tx.gimnasio.findUniqueOrThrow({
    where: { id: p.gimnasioId },
    select: { nombre: true },
  });
  await auditar(tx, { ...p, resultado: RESERVADA });
  return {
    reserva: {
      correo: correoInvitacion({
        destino,
        nombre: socio.nombre,
        gimnasio: gimnasio.nombre,
        enlace: urlDePago(deps.config, enlace.codigo),
        monto: opcion.monto,
        periodoMeses: opcion.periodoMeses,
        desde: opcion.desde,
        baja: bajaDeCorreo(deps.config, {
          gimnasio: gimnasio.nombre,
          codigoAvisos: socio.codigoAvisos,
        }),
        // El proveedor no repite el correo si la misma invitación se reintenta el mismo día.
        claveIdempotencia: `cobro-automatico-invitar:${p.socioId}:${hoy}`,
      }),
    },
  };
}

/**
 * Manda al socio la invitación al cobro automático. Devuelve `no_disponible` (la opción no
 * corresponde hoy para él), `sin_correo` (no tiene correo o no aceptó recibirlos), `ya_enviada_hoy`,
 * `fallida` (el correo no salió; no gasta el día) o `enviada`. Responde 404 si el socio no es del
 * gimnasio.
 */
export async function invitarCobroAutomatico(
  deps: DependenciasInvitacion,
  gimnasioId: string,
  socioId: string,
  usuarioId: string | null,
): Promise<ResultadoInvitacion> {
  const ahora = deps.ahora ?? new Date();
  const contexto = contextoDeSistema(gimnasioId);
  const revisada = await enContexto(deps.prisma, contexto, (tx) =>
    revisarYReservar(deps, tx, { gimnasioId, socioId, usuarioId, ahora }),
  );
  if ('resultado' in revisada) return revisada.resultado;

  const { correo } = revisada.reserva;
  // CORREO_SOLO_A: en este ambiente no se le escribe a esa dirección.
  let salio = false;
  if (deps.canales.correoPermitido(correo.destino)) {
    try {
      salio = (await deps.canales.correo.enviarCorreo(correo)).ok;
    } catch (error) {
      deps.alFallar?.(error);
    }
  }
  if (salio) return 'enviada';

  await enContexto(deps.prisma, contexto, (tx) =>
    auditar(tx, { gimnasioId, usuarioId, socioId, resultado: FALLIDA }),
  );
  return 'fallida';
}
