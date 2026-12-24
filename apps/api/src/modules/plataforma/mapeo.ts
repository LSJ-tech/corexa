import {
  alertasDeGimnasio,
  calcularEstadoSuscripcion,
  corresponderiaSuspender,
  dateAFecha,
  diasDeAtraso,
  diasSinActividad,
  estaPagando,
  fechaOpcional,
  puestaEnMarcha,
  sumarDias,
  sumarMeses,
  type AvisoPagoPendiente,
  type ResumenPlataforma,
  type FechaISO,
  type FilaPlataforma,
  type Gimnasio,
  type PagoSuscripcion,
  type SolicitudPlan,
  type Suscripcion,
  type UsoGimnasio,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';

/** Lo que se lee de la base para armar una suscripción. */
export interface FilaSuscripcion {
  precioMensual: number;
  motivoPrecio: string | null;
  pruebaHasta: Date | null;
  vigenteHasta: Date | null;
  diaCobro: number | null;
  inicio: Date | null;
  suspendidaEn: Date | null;
  motivoSuspension: string | null;
  canceladaEn: Date | null;
  motivoCancelacion: string | null;
  notas: string | null;
  plan: { id: string; nombre: string; precioMensual: number; topeSocios: number | null };
  referidoPor: { id: string; nombre: string } | null;
}

/** Para pedir esos datos con Prisma. */
export const INCLUIR_SUSCRIPCION = {
  plan: { select: { id: true, nombre: true, precioMensual: true, topeSocios: true } },
  referidoPor: { select: { id: true, nombre: true } },
} as const;

export function aSuscripcion(fila: FilaSuscripcion, hoy: FechaISO): Suscripcion {
  const pruebaHasta = fechaOpcional(fila.pruebaHasta);
  const vigenteHasta = fechaOpcional(fila.vigenteHasta);
  const estado = calcularEstadoSuscripcion({
    pruebaHasta,
    vigenteHasta,
    suspendida: fila.suspendidaEn !== null,
    cancelada: fila.canceladaEn !== null,
    hoy,
  });
  return {
    plan: fila.plan,
    precioMensual: fila.precioMensual,
    motivoPrecio: fila.motivoPrecio,
    pruebaHasta,
    vigenteHasta,
    inicio: fechaOpcional(fila.inicio),
    diaCobro: fila.diaCobro,
    estado,
    diasDeAtraso: diasDeAtraso(vigenteHasta, hoy, estado),
    corresponderiaSuspender: corresponderiaSuspender(vigenteHasta, hoy, estado),
    suspendidaEn: fila.suspendidaEn?.toISOString() ?? null,
    motivoSuspension: fila.motivoSuspension,
    canceladaEn: fila.canceladaEn?.toISOString() ?? null,
    motivoCancelacion: fila.motivoCancelacion,
    referidoPor: fila.referidoPor,
    notas: fila.notas,
  };
}

/** El plan al que vuelve el gimnasio al anular el pago, si el pago guardó el plan y el precio de antes. */
function devuelvePlanDe(fila: {
  precioAnterior?: number | null;
  planAnterior?: { nombre: string; funciones: string[] } | null;
}): PagoSuscripcion['devuelvePlan'] {
  const { planAnterior, precioAnterior } = fila;
  if (planAnterior === undefined || planAnterior === null) return null;
  if (precioAnterior === undefined || precioAnterior === null) return null;
  return {
    nombre: planAnterior.nombre,
    cobroAutomatico: planAnterior.funciones.includes('cobro_automatico'),
  };
}

export function aPagoSuscripcion(fila: {
  id: string;
  tipo: string;
  monto: number;
  meses: number;
  fechaPago: Date;
  referencia: string | null;
  documento: string | null;
  vencimientoAnterior: Date | null;
  vigenteHasta: Date;
  anulado: boolean;
  motivoAnulacion: string | null;
  anuladoEn: Date | null;
  creadoEn: Date;
  enLinea: boolean;
  precioAnterior?: number | null;
  planAnterior?: { nombre: string; funciones: string[] } | null;
}): PagoSuscripcion {
  return {
    id: fila.id,
    tipo: fila.tipo === 'cambio_plan' ? 'cambio_plan' : 'mensualidad',
    monto: fila.monto,
    meses: fila.meses,
    fechaPago: dateAFecha(fila.fechaPago),
    referencia: fila.referencia,
    documento: fila.documento,
    vencimientoAnterior: fechaOpcional(fila.vencimientoAnterior),
    vigenteHasta: dateAFecha(fila.vigenteHasta),
    anulado: fila.anulado,
    motivoAnulacion: fila.motivoAnulacion,
    anuladoEn: fila.anuladoEn?.toISOString() ?? null,
    creadoEn: fila.creadoEn.toISOString(),
    enLinea: fila.enLinea,
    // Igual que al anular: solo vuelve el plan si el pago guardó también el precio de antes.
    devuelvePlan: devuelvePlanDe(fila),
  };
}

interface FilaUso {
  gimnasio_id: string;
  socios_total: number;
  socios_activos: number;
  al_dia: number;
  por_vencer: number;
  vencidos: number;
  morosos: number;
  congelados: number;
  planes_activos: number;
  con_correo: number;
  pagos: number;
  ultimo_pago: Date | null;
  ultima_asistencia: Date | null;
  asistencias_30d: number;
  admin_ultimo_login: Date | null;
  admin_cambio_password: boolean;
  dispositivos_activos: number;
  carteles_activos: number;
}

/**
 * El uso de cada gimnasio: solo cantidades, calculadas por una función de la base de datos
 * que únicamente responde al superadmin. Nunca trae datos personales ni montos.
 */
export async function usoDeLosGimnasios(tx: ClienteTx): Promise<Map<string, UsoGimnasio>> {
  const filas = await tx.$queryRaw<FilaUso[]>`SELECT * FROM plataforma_uso_gimnasios()`;
  return new Map(
    filas.map((f) => [
      f.gimnasio_id,
      {
        sociosTotal: f.socios_total,
        sociosActivos: f.socios_activos,
        alDia: f.al_dia,
        porVencer: f.por_vencer,
        vencidos: f.vencidos,
        morosos: f.morosos,
        congelados: f.congelados,
        planesActivos: f.planes_activos,
        conCorreo: f.con_correo,
        pagos: f.pagos,
        ultimoPago: fechaOpcional(f.ultimo_pago),
        ultimaAsistencia: fechaOpcional(f.ultima_asistencia),
        asistencias30d: f.asistencias_30d,
        adminUltimoLogin: f.admin_ultimo_login?.toISOString() ?? null,
        adminCambioPassword: f.admin_cambio_password,
        dispositivosActivos: f.dispositivos_activos,
        cartelesActivos: f.carteles_activos,
      } satisfies UsoGimnasio,
    ]),
  );
}

/** Un gimnasio que aún no tiene nada: sirve si la función no devolvió su fila. */
export const USO_VACIO: UsoGimnasio = {
  sociosTotal: 0,
  sociosActivos: 0,
  alDia: 0,
  porVencer: 0,
  vencidos: 0,
  morosos: 0,
  congelados: 0,
  planesActivos: 0,
  conCorreo: 0,
  pagos: 0,
  ultimoPago: null,
  ultimaAsistencia: null,
  asistencias30d: 0,
  adminUltimoLogin: null,
  adminCambioPassword: false,
  dispositivosActivos: 0,
  cartelesActivos: 0,
};

export function aAvisoPendiente(fila: {
  id: string;
  fechaPago: Date;
  monto: number;
  meses: number;
  referencia: string | null;
  creadoEn: Date;
}): AvisoPagoPendiente {
  return {
    id: fila.id,
    fechaPago: dateAFecha(fila.fechaPago),
    monto: fila.monto,
    meses: fila.meses,
    referencia: fila.referencia,
    creadoEn: fila.creadoEn.toISOString(),
  };
}

/** La fila de un gimnasio en el panel de la plataforma: suscripción, uso, pasos y alertas. */
export function construirFila(
  gimnasio: Gimnasio,
  suscripcion: FilaSuscripcion | null,
  uso: UsoGimnasio,
  hoy: FechaISO,
  aviso: AvisoPagoPendiente | null = null,
  solicitudPlan: SolicitudPlan | null = null,
): FilaPlataforma {
  const dto = suscripcion === null ? null : aSuscripcion(suscripcion, hoy);
  return {
    gimnasio,
    suscripcion: dto,
    aviso,
    solicitudPlan,
    uso,
    pasos: puestaEnMarcha(uso),
    diasSinActividad: diasSinActividad(uso, hoy),
    alertas: alertasDeGimnasio({
      estado: dto?.estado ?? null,
      pruebaHasta: dto?.pruebaHasta as FechaISO | null,
      vigenteHasta: dto?.vigenteHasta as FechaISO | null,
      gimnasioActivo: gimnasio.activo,
      creadoEn: gimnasio.creadoEn,
      uso,
      topeSocios: suscripcion?.plan.topeSocios ?? null,
      avisoPago:
        aviso === null ? null : { monto: aviso.monto, fechaPago: aviso.fechaPago as FechaISO },
      hoy,
    }),
  };
}

const GRAVEDAD: Record<string, number> = { alta: 0, media: 1, baja: 2 };
const peorGravedad = (fila: FilaPlataforma) =>
  Math.min(3, ...fila.alertas.map((alerta) => GRAVEDAD[alerta.gravedad] ?? 3));

/** Primero los que más atención piden; a igual gravedad, por nombre. */
export function ordenarFilas(filas: FilaPlataforma[]): FilaPlataforma[] {
  return [...filas].sort(
    (a, b) =>
      peorGravedad(a) - peorGravedad(b) || a.gimnasio.nombre.localeCompare(b.gimnasio.nombre, 'es'),
  );
}

/**
 * Los números del panel. Son lo que los gimnasios le pagan a la plataforma y cantidades de
 * uso: nunca el dinero que cobra cada gimnasio a sus socios.
 */
export function calcularTotales(
  filas: FilaPlataforma[],
  hoy: FechaISO,
): ResumenPlataforma['totales'] {
  // Último día del mes de hoy: el primer día del mes siguiente, menos uno.
  const finDeMes = sumarDias(sumarMeses(hoy, 1), -1);
  const activos = filas.filter((fila) => fila.gimnasio.activo);
  const conSuscripcion = activos.flatMap((fila) =>
    fila.suscripcion === null ? [] : [fila.suscripcion],
  );
  const suma = (lista: typeof conSuscripcion) =>
    lista.reduce((total, s) => total + s.precioMensual, 0);

  const pagando = conSuscripcion.filter((s) => estaPagando(s.estado));
  const porCobrar = pagando.filter(
    (s) => s.vigenteHasta !== null && s.vigenteHasta >= hoy && s.vigenteHasta <= finDeMes,
  );
  const atrasadas = conSuscripcion.filter((s) => s.estado === 'vencida');
  const cuenta = (estado: string) => filas.filter((f) => f.suscripcion?.estado === estado).length;

  return {
    gimnasiosActivos: activos.length,
    gimnasiosTotal: filas.length,
    sociosActivos: activos.reduce((total, fila) => total + fila.uso.sociosActivos, 0),
    recurrenteMensual: suma(pagando),
    porCobrarEsteMes: { cantidad: porCobrar.length, monto: suma(porCobrar) },
    atrasadas: { cantidad: atrasadas.length, monto: suma(atrasadas) },
    enPrueba: cuenta('en_prueba'),
    sinPago: activos.filter((f) => f.suscripcion?.estado === 'sin_pago').length,
    suspendidos: cuenta('suspendida'),
    requierenAtencion: activos.filter((fila) => peorGravedad(fila) <= 1).length,
    avisosPorConfirmar: filas.filter((fila) => fila.aviso !== null).length,
    solicitudesPlanPorConfirmar: filas.filter((fila) => fila.solicitudPlan !== null).length,
  };
}
