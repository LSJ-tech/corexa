import {
  cobroDeSuscripcion,
  cobroParaPasarAPro,
  dateAFecha,
  fechaOpcional,
  type EstadoSuscripcion,
  type FechaISO,
  type OfertaPro,
  type SolicitudPlan,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { funcionesDelGimnasio } from '../plataforma/funciones.js';
import type { FilaSuscripcion } from '../plataforma/mapeo.js';

/**
 * La oferta del plan Pro de "Mi suscripción" y el cálculo de lo que cuesta pedirlo. Lo comparten
 * la lectura (qué se le muestra al gimnasio) y el pedido (qué monto se guarda), para que sean
 * siempre el mismo número.
 */

type FilaDeCobro = Pick<FilaSuscripcion, 'vigenteHasta' | 'pruebaHasta' | 'inicio' | 'diaCobro'>;

/** Lo que cuesta pagar 1 mes hoy a ese precio y hasta cuándo cubre (con el día de cobro común). */
export function cobroDeUnMes(
  fila: FilaDeCobro,
  hoy: FechaISO,
  diaCobroPlataforma: number,
  precio: number,
) {
  return cobroDeSuscripcion({
    vigenteHasta: fechaOpcional(fila.vigenteHasta),
    pruebaHasta: fechaOpcional(fila.pruebaHasta),
    inicio: fechaOpcional(fila.inicio),
    diaCobro: fila.diaCobro ?? diaCobroPlataforma,
    fechaPago: hoy,
    meses: 1,
    precio,
  });
}

export interface DatosOferta {
  suscripcion: FilaDeCobro & Pick<FilaSuscripcion, 'precioMensual'>;
  estado: EstadoSuscripcion;
  hoy: FechaISO;
  diaCobroPlataforma: number;
  /** El cobro en línea está disponible en el servidor: sin él, nadie pagaría un Pro que no puede usar. */
  cobroDisponible: boolean;
}

/**
 * El Pro que se le ofrece al gimnasio del contexto y lo que pagaría hoy por pasarse; nulo si no
 * corresponde ofrecerlo: cobro en línea no disponible, suscripción cerrada, su plan ya incluye
 * el cobro en línea o no hay un plan Pro activo.
 */
export async function calcularOfertaPro(
  tx: ClienteTx,
  datos: DatosOferta,
): Promise<OfertaPro | null> {
  const { suscripcion, estado, hoy } = datos;
  if (!datos.cobroDisponible) return null;
  if (estado === 'suspendida' || estado === 'cancelada') return null;
  if ((await funcionesDelGimnasio(tx)).includes('cobro_en_linea')) return null;
  const [pro] = await tx.$queryRaw<{ id: string; nombre: string; precio_mensual: number }[]>`
    SELECT id::text AS "id", nombre, precio_mensual FROM plan_pro_ofrecido()`;
  if (pro === undefined) return null;
  const mensualidadPro = cobroDeUnMes(
    suscripcion,
    hoy,
    datos.diaCobroPlataforma,
    pro.precio_mensual,
  ).monto;
  return {
    planId: pro.id,
    nombre: pro.nombre,
    precioMensual: pro.precio_mensual,
    cobro: cobroParaPasarAPro({
      estado,
      precioActual: suscripcion.precioMensual,
      precioPro: pro.precio_mensual,
      vigenteHasta: fechaOpcional(suscripcion.vigenteHasta),
      hoy,
      mensualidadPro,
    }),
  };
}

/** La solicitud como la ve el gimnasio: con el nombre y el precio del plan que pidió. */
export function aSolicitudPlan(
  fila: {
    id: string;
    tipo: string;
    monto: number;
    meses: number;
    dias: number;
    fechaPago: Date | null;
    referencia: string | null;
    estado: string;
    motivoRechazo: string | null;
    creadoEn: Date;
  },
  plan: { nombre: string; precioMensual: number },
): SolicitudPlan {
  return {
    id: fila.id,
    planNombre: plan.nombre,
    precioMensual: plan.precioMensual,
    tipo: fila.tipo as SolicitudPlan['tipo'],
    monto: fila.monto,
    meses: fila.meses,
    dias: fila.dias,
    fechaPago: fila.fechaPago === null ? null : dateAFecha(fila.fechaPago),
    referencia: fila.referencia,
    estado: fila.estado as SolicitudPlan['estado'],
    motivoRechazo: fila.motivoRechazo,
    creadoEn: fila.creadoEn.toISOString(),
  };
}
