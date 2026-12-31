import {
  dateAFecha,
  diaDe,
  type CobroAutomaticoSocio,
  type EstadoSuscripcionCobro,
  type Relacion,
  type SocioDetalle,
  type ViaAutorizacion,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { noEncontrado } from '../../lib/errores.js';
import { activadasAlgunaVez } from '../cobro-automatico/cancelacion.js';
import { opcionAutomatica } from '../cobro-automatico/inscripcion.js';
import {
  cuentaAlcanzaMercadoPago,
  gimnasioPuedeCobrarAutomatico,
} from '../cobro-en-linea/cuenta.js';
import { deudaDeFila } from '../pagos/deuda.js';
import { ultimoRecordatorioDeSocio } from '../recordatorios/ultimo.js';
import { resumenDeSocio } from './consultas.js';

/** La última suscripción cancelada de la membresía que llegó a activarse alguna vez. */
async function ultimaCanceladaActivada(tx: ClienteTx, membresiaId: string) {
  const canceladas = await tx.suscripcionCobro.findMany({
    where: { membresiaId, estado: 'cancelada' },
    orderBy: [{ canceladaEn: 'desc' }, { id: 'desc' }],
  });
  const activadas = await activadasAlgunaVez(
    tx,
    canceladas.map((c) => c.id),
  );
  return canceladas.find((c) => activadas.has(c.id)) ?? null;
}

/**
 * El cobro automático de la membresía del socio, como lo ve el equipo: el vigente (activo o
 * pausado) o, si no hay, el último que se canceló después de haberse activado. Una inscripción sin
 * terminar no se muestra, ni una que se canceló o descartó antes de que el socio la autorizara.
 */
async function cobroAutomaticoDe(
  tx: ClienteTx,
  membresiaId: string,
): Promise<CobroAutomaticoSocio | null> {
  const s =
    (await tx.suscripcionCobro.findFirst({
      where: { membresiaId, estado: { in: ['activa', 'pausada'] } },
    })) ?? (await ultimaCanceladaActivada(tx, membresiaId));
  if (s === null) return null;
  return {
    // La base solo admite estos estados (CHECK).
    estado: s.estado as EstadoSuscripcionCobro,
    monto: s.monto,
    montoNuevo: s.montoNuevo,
    rigeDesde: s.rigeDesde === null ? null : dateAFecha(s.rigeDesde),
    proximoCargo: s.proximoCargo === null ? null : dateAFecha(s.proximoCargo),
    desalineada: s.desalineada,
    // Importa si hay algo que llevar a Mercado Pago (vigente, o cancelada que allá todavía no lo sabe).
    llegaAMercadoPago:
      s.estado === 'cancelada' && !s.desalineada ? true : await cuentaAlcanzaMercadoPago(tx),
    periodoMeses: s.periodoMeses,
  };
}

/**
 * Se le puede mandar la invitación al cobro automático: tiene correo con consentimiento, el gimnasio
 * lo ofrece y la opción está disponible para él (la misma regla de su página de pago). Lo barato
 * se mira primero, porque cada respuesta que trae la ficha pasa por aquí.
 */
async function puedeInvitar(
  tx: ClienteTx,
  socio: {
    id: string;
    gimnasioId: string;
    activo: boolean;
    email: string | null;
    aceptaCorreo: boolean;
  },
  membresia: { estado: string; plan: { duracionMeses: number | null } } | undefined,
): Promise<boolean> {
  if (!socio.activo || !socio.aceptaCorreo || (socio.email ?? '').trim() === '') return false;
  if (membresia?.estado !== 'activa' || membresia.plan.duracionMeses === null) return false;
  if (!(await gimnasioPuedeCobrarAutomatico(tx, socio.gimnasioId))) return false;
  return (await opcionAutomatica(tx, socio.id))?.tipo === 'disponible';
}

/** La autorización de un adulto más reciente de las que quedaron con el socio. */
async function autorizacionDatosDe(
  tx: ClienteTx,
  socioId: string,
): Promise<SocioDetalle['autorizacionDatos']> {
  const fila = await tx.autorizacion.findFirst({
    where: { socioId },
    orderBy: [{ respondidaEn: 'desc' }, { id: 'desc' }],
    select: {
      adultoNombre: true,
      menorCorreo: true,
      relacion: true,
      respondidaEn: true,
      via: true,
    },
  });
  if (!fila?.respondidaEn) return null;
  return {
    adulto: fila.adultoNombre,
    correoMenor: fila.menorCorreo,
    // La base solo admite estos valores (CHECK).
    relacion: fila.relacion as Relacion,
    fecha: fila.respondidaEn.toISOString(),
    via: fila.via as ViaAutorizacion,
  };
}

/** Ficha completa de un socio, o null si no está en el gimnasio del contexto. */
export async function detalleDeSocio(tx: ClienteTx, id: string): Promise<SocioDetalle | null> {
  const socio = await tx.socio.findUnique({
    where: { id, eliminadoEn: null },
    include: {
      membresias: {
        where: { estado: { not: 'terminada' } },
        include: { plan: true, _count: { select: { pagos: { where: { anulado: false } } } } },
        take: 1,
      },
    },
  });
  const resumen = await resumenDeSocio(tx, id);
  if (socio === null || resumen === null) return null;
  const membresia = socio.membresias[0];
  const cobroAutomatico =
    membresia === undefined ? null : await cobroAutomaticoDe(tx, membresia.id);
  return {
    ...resumen,
    sexo: socio.sexo as SocioDetalle['sexo'],
    fechaIngreso: socio.fechaIngreso === null ? null : dateAFecha(socio.fechaIngreso),
    fechaNacimiento: socio.fechaNacimiento === null ? null : dateAFecha(socio.fechaNacimiento),
    aceptaWhatsapp: socio.aceptaWhatsapp,
    aceptaWhatsappEn: socio.aceptaWhatsappEn?.toISOString() ?? null,
    whatsappBajaEn: socio.whatsappBajaEn?.toISOString() ?? null,
    aceptaCorreo: socio.aceptaCorreo,
    aceptaCorreoEn: socio.aceptaCorreoEn?.toISOString() ?? null,
    correoBajaEn: socio.correoBajaEn?.toISOString() ?? null,
    autorizacionDatos: await autorizacionDatosDe(tx, id),
    cobroAutomatico,
    puedeInvitarCobroAutomatico: await puedeInvitar(tx, socio, membresia),
    ultimoRecordatorio: await ultimoRecordatorioDeSocio(tx, id),
    membresia:
      membresia === undefined
        ? null
        : {
            id: membresia.id,
            inicio: dateAFecha(membresia.inicio),
            vencimiento: dateAFecha(membresia.vencimiento),
            diaPago: membresia.diaPago ?? diaDe(dateAFecha(membresia.vencimiento)),
            estado: membresia.estado,
            tienePagos: membresia._count.pagos > 0,
            plan: {
              id: membresia.plan.id,
              nombre: membresia.plan.nombre,
              precio: membresia.plan.precio,
            },
            precioEspecial:
              membresia.precioEspecial === null || membresia.motivoPrecioEspecial === null
                ? null
                : { monto: membresia.precioEspecial, motivo: membresia.motivoPrecioEspecial },
            deuda: deudaDeFila({
              vencimiento: membresia.vencimiento,
              diaPago: membresia.diaPago,
              duracionDias: membresia.plan.duracionDias,
              duracionMeses: membresia.plan.duracionMeses,
              precioPlan: membresia.plan.precio,
              precioEspecial: membresia.precioEspecial,
              estado: resumen.estadoCobranza,
            }),
            congelamiento:
              membresia.congeladaDesde === null
                ? null
                : {
                    desde: dateAFecha(membresia.congeladaDesde),
                    motivo: membresia.motivoCongelamiento ?? '',
                  },
          },
  };
}

/** Como detalleDeSocio, pero responde 404 si no está. */
export async function detalleExistente(tx: ClienteTx, id: string): Promise<SocioDetalle> {
  const socio = await detalleDeSocio(tx, id);
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
  return socio;
}
