import { dateAFecha, diaDe, type SocioDetalle } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { noEncontrado } from '../../lib/errores.js';
import { deudaDeFila } from '../pagos/deuda.js';
import { resumenDeSocio } from './consultas.js';

/** Ficha completa de un socio, o null si no está en el gimnasio del contexto. */
export async function detalleDeSocio(tx: ClienteTx, id: string): Promise<SocioDetalle | null> {
  const [socio, resumen] = await Promise.all([
    tx.socio.findUnique({
      where: { id, eliminadoEn: null },
      include: {
        membresias: {
          where: { estado: { not: 'terminada' } },
          include: { plan: true, _count: { select: { pagos: { where: { anulado: false } } } } },
          take: 1,
        },
      },
    }),
    resumenDeSocio(tx, id),
  ]);
  if (socio === null || resumen === null) return null;
  const membresia = socio.membresias[0];
  return {
    ...resumen,
    sexo: socio.sexo as SocioDetalle['sexo'],
    fechaIngreso: socio.fechaIngreso === null ? null : dateAFecha(socio.fechaIngreso),
    fechaNacimiento: socio.fechaNacimiento === null ? null : dateAFecha(socio.fechaNacimiento),
    aceptaWhatsapp: socio.aceptaWhatsapp,
    aceptaWhatsappEn: socio.aceptaWhatsappEn?.toISOString() ?? null,
    aceptaCorreo: socio.aceptaCorreo,
    aceptaCorreoEn: socio.aceptaCorreoEn?.toISOString() ?? null,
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
