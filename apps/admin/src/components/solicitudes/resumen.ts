import {
  formatearFecha,
  formatearPesos,
  type EstadoSolicitud,
  type FechaISO,
  type Solicitud,
} from '@corexa/shared';

/** Cómo se llama cada estado de una solicitud, para quien la mira. */
export const TEXTO_ESTADO_SOLICITUD: Record<EstadoSolicitud, string> = {
  pendiente: 'Esperando aprobación',
  aprobada: 'Aprobada',
  rechazada: 'Rechazada',
  vencida: 'Venció sin respuesta',
  no_aplicable: 'Ya no se pudo aplicar',
};

const nombreDelSocio = (s: Solicitud) =>
  s.socio === null ? 'un socio que ya no existe' : `${s.socio.nombre} ${s.socio.apellido}`;

/** Qué se haría si se aprueba, con los datos de hoy. */
export function resumenDeSolicitud(s: Solicitud): { titulo: string; detalle: string | null } {
  if (s.tipo === 'autorizar_ingreso') {
    return { titulo: `Autorizar el ingreso de ${nombreDelSocio(s)}`, detalle: null };
  }
  if (s.pago === null) {
    return { titulo: `Anular un pago de ${nombreDelSocio(s)}`, detalle: null };
  }
  return {
    titulo: `Anular el pago de ${formatearPesos(s.pago.monto)} del ${formatearFecha(s.pago.fechaPago as FechaISO)} de ${nombreDelSocio(s)}`,
    detalle: `El vencimiento volverá al ${formatearFecha(s.pago.vencimientoAnterior as FechaISO)}.`,
  };
}

/** Cuánto falta para que venza una solicitud pendiente, en palabras. */
export function tiempoRestante(venceEn: string, ahora: number): string {
  const minutos = Math.max(0, Math.ceil((new Date(venceEn).getTime() - ahora) / 60_000));
  if (minutos < 60) return `Vence en ${String(minutos)} min`;
  const horas = Math.floor(minutos / 60);
  return `Vence en ${String(horas)} h`;
}
