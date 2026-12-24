import {
  dateAFecha,
  diferenciaEnDias,
  formatearFecha,
  hoyEnChile,
  type FechaISO,
} from './fechas.js';
import { formatearPesos } from './moneda.js';
import { diaDe, sumarMesesConDia } from './periodos.js';

/**
 * Suscripción de un gimnasio a COREXA (diseño 2026-12-02): la mensualidad que el gimnasio le
 * paga a la plataforma, por transferencia. Es el mismo estilo de la cobranza de socios: el
 * estado se calcula, nunca se guarda a mano. Nada de aquí cobra ni bloquea por sí solo:
 * suspender es una decisión del superadmin.
 */

export const ESTADOS_SUSCRIPCION = [
  'sin_pago',
  'en_prueba',
  'activa',
  'por_vencer',
  'vencida',
  'suspendida',
  'cancelada',
] as const;
export type EstadoSuscripcion = (typeof ESTADOS_SUSCRIPCION)[number];

/** Días antes del vencimiento en que la suscripción pasa a "por vencer". */
export const DIAS_AVISO_SUSCRIPCION = 7;
/** Con más días de atraso que estos, el sistema sugiere suspender (no suspende solo). */
export const DIAS_GRACIA_SUSCRIPCION = 7;
/** Sin pagos, ingresos ni visitas del administrador por estos días = "sin actividad". */
export const DIAS_SIN_ACTIVIDAD = 7;
/** Una prueba que termina en este plazo o menos aparece entre lo que requiere atención. */
export const DIAS_AVISO_PRUEBA = 3;
/** Desde este porcentaje de su tope de socios, se avisa que está cerca. */
export const PORCENTAJE_CERCA_DEL_TOPE = 90;

export interface DatosEstadoSuscripcion {
  pruebaHasta: FechaISO | null;
  vigenteHasta: FechaISO | null;
  suspendida: boolean;
  cancelada: boolean;
  hoy: FechaISO;
}

/**
 * Cancelada y suspendida mandan sobre todo. Con un período pagado, cuenta el vencimiento.
 * Sin pagos todavía, cuenta la prueba; sin prueba vigente, "sin pago".
 * El plan es válido hasta el final del día de `vigenteHasta` (igual que un socio).
 */
export function calcularEstadoSuscripcion(datos: DatosEstadoSuscripcion): EstadoSuscripcion {
  if (datos.cancelada) return 'cancelada';
  if (datos.suspendida) return 'suspendida';
  if (datos.vigenteHasta !== null) {
    const dias = diferenciaEnDias(datos.vigenteHasta, datos.hoy);
    if (dias > DIAS_AVISO_SUSCRIPCION) return 'activa';
    return dias >= 0 ? 'por_vencer' : 'vencida';
  }
  if (datos.pruebaHasta !== null && diferenciaEnDias(datos.pruebaHasta, datos.hoy) >= 0) {
    return 'en_prueba';
  }
  return 'sin_pago';
}

/**
 * Días antes del vencimiento en que sale el correo "por vencer". No es `DIAS_AVISO_SUSCRIPCION`,
 * que solo cambia el estado que se muestra.
 */
export const DIAS_CORREO_POR_VENCER = 5;
export const TIPOS_AVISO_COREXA = ['por_vencer', 'vencimiento', 'prueba'] as const;
export type TipoAvisoCorexa = (typeof TIPOS_AVISO_COREXA)[number];

/**
 * Qué correo de COREXA le corresponde hoy a un gimnasio (diseño 2026-12-24), o `null` si ninguno.
 * `fecha`: el vencimiento o el fin de la prueba al que se refiere.
 */
export function avisoDeSuscripcion(
  datos: DatosEstadoSuscripcion,
): { tipo: TipoAvisoCorexa; fecha: FechaISO } | null {
  const { vigenteHasta, pruebaHasta, hoy } = datos;
  if (datos.cancelada || datos.suspendida) return null;
  if (vigenteHasta !== null) {
    const dias = diferenciaEnDias(vigenteHasta, hoy);
    if (dias > DIAS_CORREO_POR_VENCER || dias < -DIAS_GRACIA_SUSCRIPCION) return null;
    return { tipo: dias > 0 ? 'por_vencer' : 'vencimiento', fecha: vigenteHasta };
  }
  if (pruebaHasta === null) return null;
  const dias = diferenciaEnDias(pruebaHasta, hoy);
  if (dias < 0 || dias > DIAS_AVISO_PRUEBA) return null;
  return { tipo: 'prueba', fecha: pruebaHasta };
}

/** Días de atraso de una suscripción vencida (0 si no lo está). */
export function diasDeAtraso(
  vigenteHasta: FechaISO | null,
  hoy: FechaISO,
  estado: EstadoSuscripcion,
): number {
  if (estado !== 'vencida' || vigenteHasta === null) return 0;
  return -diferenciaEnDias(vigenteHasta, hoy);
}

/** El sistema sugiere suspender cuando el atraso supera la gracia; la decisión es del superadmin. */
export function corresponderiaSuspender(
  vigenteHasta: FechaISO | null,
  hoy: FechaISO,
  estado: EstadoSuscripcion,
): boolean {
  return diasDeAtraso(vigenteHasta, hoy, estado) > DIAS_GRACIA_SUSCRIPCION;
}

/** Estados en los que el gimnasio le está pagando a la plataforma (cuentan para lo recurrente). */
export function estaPagando(estado: EstadoSuscripcion): boolean {
  return estado === 'activa' || estado === 'por_vencer' || estado === 'vencida';
}

/** Día del mes en que vencen las mensualidades si la plataforma no define otro. */
export const DIA_COBRO_POR_DEFECTO = 25;
/** Un primer tramo de menos días que estos suma además un mes completo. */
export const DIAS_MINIMOS_PRIMER_TRAMO = 7;
/** Los meses se prorratean sobre un mes comercial de 30 días. */
const DIAS_DEL_MES_COMERCIAL = 30;

export interface DatosCobroSuscripcion {
  /** Hasta cuándo estaba pagado (nulo si nunca había pagado). */
  vigenteHasta: FechaISO | null;
  pruebaHasta: FechaISO | null;
  /** Desde cuándo usa COREXA; solo cuenta en el primer pago sin prueba. */
  inicio: FechaISO | null;
  /** Día del mes en que vence cada período (1 a 31; del 29 al 31 se ajusta al fin de mes). */
  diaCobro: number;
  fechaPago: FechaISO;
  meses: number;
  /** Precio mensual acordado, en pesos. */
  precio: number;
}

export interface CobroSuscripcion {
  /** Desde dónde cuenta este pago. */
  desde: FechaISO;
  /** Hasta cuándo queda pagado: siempre un día de cobro. */
  vigenteHasta: FechaISO;
  monto: number;
  /** Días del tramo proporcional del principio (0 si el pago son solo meses completos). */
  dias: number;
  /** Hasta cuándo estaba pagado antes de este pago (nulo si nunca había pagado). */
  vencimientoAnterior: FechaISO | null;
}

/** El siguiente día de cobro, estrictamente después de `desde`. */
function siguienteDiaDeCobro(desde: FechaISO, diaCobro: number): FechaISO {
  const esteMes = sumarMesesConDia(desde, 0, diaCobro);
  return esteMes > desde ? esteMes : sumarMesesConDia(desde, 1, diaCobro);
}

/**
 * Desde dónde cuenta un pago: donde terminaba lo pagado, la fecha del pago o el inicio. Sin nada
 * pagado, cuenta desde el inicio, salvo que su primer tramo ya haya pasado entero: pagar un
 * período que terminó antes de pagarlo dejaría al gimnasio vencido, así que cuenta desde el pago.
 */
function desdeDelPago(datos: DatosCobroSuscripcion): FechaISO {
  const base = datos.vigenteHasta ?? datos.pruebaHasta;
  if (base === null) {
    const { inicio, fechaPago, diaCobro } = datos;
    if (inicio === null) return fechaPago;
    return siguienteDiaDeCobro(inicio, diaCobro) < fechaPago ? fechaPago : inicio;
  }
  // Al día: sigue donde terminaba. Atrasado: desde el pago, sin cobrar el tiempo sin pagar.
  return diferenciaEnDias(base, datos.fechaPago) >= 0 ? base : datos.fechaPago;
}

/**
 * Cuánto cubre y cuánto cuesta un pago de `meses` meses (diseño 2026-12-14). La vigencia termina
 * siempre en el día de cobro, y un pago no lo mueve.
 * - Si el día de `desde` ya es el día de cobro: `meses` meses completos.
 * - Si no, el primer mes es el tramo hasta el siguiente día de cobro, a `precio × días / 30`. Si
 *   el tramo es menor que `DIAS_MINIMOS_PRIMER_TRAMO` días, suma además un mes completo.
 */
export function cobroDeSuscripcion(datos: DatosCobroSuscripcion): CobroSuscripcion {
  const { diaCobro, meses, precio } = datos;
  if (!Number.isInteger(meses) || meses < 1) {
    throw new RangeError('Los meses deben ser un número entero desde 1.');
  }
  if (!Number.isInteger(diaCobro) || diaCobro < 1 || diaCobro > 31) {
    throw new RangeError('El día de cobro debe ser un número entero de 1 a 31.');
  }
  const desde = desdeDelPago(datos);
  const vencimientoAnterior = datos.vigenteHasta;
  const esteMes = sumarMesesConDia(desde, 0, diaCobro);
  if (esteMes === desde) {
    return {
      desde,
      vigenteHasta: sumarMesesConDia(desde, meses, diaCobro),
      monto: meses * precio,
      dias: 0,
      vencimientoAnterior,
    };
  }
  const siguiente = siguienteDiaDeCobro(desde, diaCobro);
  const dias = diferenciaEnDias(siguiente, desde);
  const mesesCompletos = dias < DIAS_MINIMOS_PRIMER_TRAMO ? meses : meses - 1;
  return {
    desde,
    vigenteHasta: sumarMesesConDia(siguiente, mesesCompletos, diaCobro),
    monto: Math.round((precio * dias) / DIAS_DEL_MES_COMERCIAL) + mesesCompletos * precio,
    dias,
    vencimientoAnterior,
  };
}

export type TipoCobroPro = 'diferencia' | 'mensualidad' | 'sin_cobro';

export interface DatosCobroParaPasarAPro {
  estado: EstadoSuscripcion;
  precioActual: number;
  precioPro: number;
  vigenteHasta: FechaISO | null;
  hoy: FechaISO;
  /** Una mensualidad del Pro pagada hoy, calculada con `cobroDeSuscripcion`. */
  mensualidadPro: number;
}

export interface CobroParaPasarAPro {
  tipo: TipoCobroPro;
  monto: number;
  /** Meses completos que quedan pagados (solo en la diferencia). */
  meses: number;
  /** Días que sobran después de los meses completos, hasta 30. */
  dias: number;
}

/**
 * Cuánto paga un gimnasio para pasar al Pro (diseño 2026-12-14). Con tiempo pagado, solo la
 * diferencia entre los precios por lo que le queda: los meses completos desde hoy más los días
 * sobrantes, prorrateados sobre 30. Vencido o sin pagos, una mensualidad del Pro. En prueba, nada.
 */
export function cobroParaPasarAPro(datos: DatosCobroParaPasarAPro): CobroParaPasarAPro {
  const { estado, vigenteHasta, hoy } = datos;
  if (estado === 'suspendida' || estado === 'cancelada') {
    throw new RangeError('Una suscripción suspendida o cancelada no puede pasar al Pro.');
  }
  if (estado === 'en_prueba') return { tipo: 'sin_cobro', monto: 0, meses: 0, dias: 0 };
  const conTiempoPagado = estado === 'activa' || estado === 'por_vencer';
  if (!conTiempoPagado || vigenteHasta === null) {
    return { tipo: 'mensualidad', monto: datos.mensualidadPro, meses: 1, dias: 0 };
  }
  const diaHoy = diaDe(hoy);
  let meses = 0;
  while (sumarMesesConDia(hoy, meses + 1, diaHoy) <= vigenteHasta) meses += 1;
  const sobrante = diferenciaEnDias(vigenteHasta, sumarMesesConDia(hoy, meses, diaHoy));
  const dias = Math.min(Math.max(sobrante, 0), DIAS_DEL_MES_COMERCIAL);
  const diferencia = Math.max(0, datos.precioPro - datos.precioActual);
  return {
    tipo: 'diferencia',
    monto: diferencia * meses + Math.round((diferencia * dias) / DIAS_DEL_MES_COMERCIAL),
    meses,
    dias,
  };
}

// --- Uso del gimnasio (solo cantidades: nunca datos personales ni montos) -----------------

export interface UsoGimnasio {
  sociosTotal: number;
  sociosActivos: number;
  alDia: number;
  porVencer: number;
  vencidos: number;
  morosos: number;
  congelados: number;
  planesActivos: number;
  /** Socios activos que autorizaron correo y tienen dirección. */
  conCorreo: number;
  /** Pagos de socios registrados (sin anulados). Es una cantidad, no un monto. */
  pagos: number;
  ultimoPago: FechaISO | null;
  ultimaAsistencia: FechaISO | null;
  asistencias30d: number;
  /** Instante (ISO) del último ingreso de su administrador. */
  adminUltimoLogin: string | null;
  adminCambioPassword: boolean;
  dispositivosActivos: number;
  cartelesActivos: number;
}

export const PASOS_PUESTA_EN_MARCHA = [
  { clave: 'admin', etiqueta: 'El administrador ya entró y creó su contraseña' },
  { clave: 'planes', etiqueta: 'Tiene planes creados' },
  { clave: 'socios', etiqueta: 'Tiene socios cargados' },
  { clave: 'pago', etiqueta: 'Registró un pago de un socio' },
  { clave: 'asistencia', etiqueta: 'Tiene tablet o cartel de ingreso activo' },
  { clave: 'correo', etiqueta: 'Tiene socios con correo autorizado' },
] as const;
export type PasoPuestaEnMarcha = (typeof PASOS_PUESTA_EN_MARCHA)[number]['clave'];

export interface EstadoPaso {
  clave: PasoPuestaEnMarcha;
  etiqueta: string;
  cumplido: boolean;
}

export function puestaEnMarcha(uso: UsoGimnasio): EstadoPaso[] {
  const cumplidos: Record<PasoPuestaEnMarcha, boolean> = {
    admin: uso.adminCambioPassword && uso.adminUltimoLogin !== null,
    planes: uso.planesActivos > 0,
    socios: uso.sociosTotal > 0,
    pago: uso.pagos > 0,
    asistencia: uso.dispositivosActivos + uso.cartelesActivos > 0,
    correo: uso.conCorreo > 0,
  };
  return PASOS_PUESTA_EN_MARCHA.map((paso) => ({ ...paso, cumplido: cumplidos[paso.clave] }));
}

/**
 * Días desde la última señal de vida: un pago, un ingreso a la sala o un ingreso del
 * administrador. Nulo si nunca hubo ninguna.
 */
export function diasSinActividad(uso: UsoGimnasio, hoy: FechaISO): number | null {
  const señales: FechaISO[] = [];
  if (uso.ultimoPago !== null) señales.push(uso.ultimoPago);
  if (uso.ultimaAsistencia !== null) señales.push(uso.ultimaAsistencia);
  if (uso.adminUltimoLogin !== null) señales.push(hoyEnChile(new Date(uso.adminUltimoLogin)));
  if (señales.length === 0) return null;
  // La señal más reciente es la que está a menos días de hoy.
  return Math.min(...señales.map((fecha) => diferenciaEnDias(hoy, fecha)));
}

// --- Lo que requiere atención --------------------------------------------------------------

export type GravedadAlerta = 'alta' | 'media' | 'baja';
export interface Alerta {
  clave:
    | 'suspender'
    | 'vencida'
    | 'por_vencer'
    | 'prueba_termina'
    | 'sin_pago'
    | 'aviso_pago'
    | 'sin_suscripcion'
    | 'sin_actividad'
    | 'sin_terminar'
    | 'cerca_del_tope';
  gravedad: GravedadAlerta;
  mensaje: string;
}

export interface DatosAlertas {
  /** Nulo si el gimnasio aún no tiene una suscripción. */
  estado: EstadoSuscripcion | null;
  pruebaHasta: FechaISO | null;
  vigenteHasta: FechaISO | null;
  gimnasioActivo: boolean;
  creadoEn: string;
  uso: UsoGimnasio;
  topeSocios: number | null;
  /** Lo que el gimnasio avisó que transfirió y falta confirmar. */
  avisoPago?: { monto: number; fechaPago: FechaISO } | null;
  hoy: FechaISO;
}

const plural = (n: number, uno: string, varios: string) => `${String(n)} ${n === 1 ? uno : varios}`;

const alerta = (clave: Alerta['clave'], gravedad: GravedadAlerta, mensaje: string): Alerta => ({
  clave,
  gravedad,
  mensaje,
});

/** "hoy" o "en 3 días", para un plazo que se acerca. */
const dentroDe = (dias: number): string =>
  dias === 0 ? 'hoy' : `en ${plural(dias, 'día', 'días')}`;

function alertaDeAvisoPago(datos: DatosAlertas): Alerta | null {
  const aviso = datos.avisoPago;
  if (aviso === undefined || aviso === null) return null;
  const monto = formatearPesos(aviso.monto);
  return alerta(
    'aviso_pago',
    'alta',
    `Avisó que transfirió ${monto} el ${formatearFecha(aviso.fechaPago)}: falta confirmarlo.`,
  );
}

/** La alerta que corresponde al estado de la suscripción: a lo más una. */
function alertaDeEstado(datos: DatosAlertas): Alerta | null {
  const { estado, hoy, vigenteHasta, pruebaHasta } = datos;
  if (estado === null) return alerta('sin_suscripcion', 'media', 'Aún no tiene un plan asignado.');
  if (corresponderiaSuspender(vigenteHasta, hoy, estado)) {
    const atraso = plural(diasDeAtraso(vigenteHasta, hoy, estado), 'día', 'días');
    return alerta(
      'suspender',
      'alta',
      `Lleva ${atraso} sin pagar: corresponde revisar si se suspende.`,
    );
  }
  if (estado === 'vencida') return alerta('vencida', 'alta', 'Su mensualidad está vencida.');
  if (estado === 'sin_pago') {
    return alerta('sin_pago', 'media', 'No tiene un período pagado ni una prueba vigente.');
  }
  if (estado === 'por_vencer' && vigenteHasta !== null) {
    const dias = diferenciaEnDias(vigenteHasta, hoy);
    return alerta('por_vencer', 'media', `Su mensualidad vence ${dentroDe(dias)}.`);
  }
  if (estado === 'en_prueba' && pruebaHasta !== null) {
    const dias = diferenciaEnDias(pruebaHasta, hoy);
    return dias <= DIAS_AVISO_PRUEBA
      ? alerta('prueba_termina', 'media', `Su prueba termina ${dentroDe(dias)}.`)
      : null;
  }
  return null;
}

/** Un gimnasio con la suscripción cerrada, o recién creado, no se juzga por su actividad. */
function alertaDeActividad(datos: DatosAlertas): Alerta | null {
  const { estado, uso, hoy } = datos;
  if (estado === 'suspendida' || estado === 'cancelada') return null;
  if (diferenciaEnDias(hoy, hoyEnChile(new Date(datos.creadoEn))) < DIAS_SIN_ACTIVIDAD) return null;
  if (puestaEnMarcha(uso).filter((paso) => paso.cumplido).length < 3) {
    return alerta('sin_terminar', 'media', 'Aún no termina de configurar el sistema.');
  }
  const dias = diasSinActividad(uso, hoy);
  if (dias !== null && dias < DIAS_SIN_ACTIVIDAD) return null;
  return alerta(
    'sin_actividad',
    'media',
    dias === null
      ? 'Nunca ha tenido actividad.'
      : `Sin actividad hace ${plural(dias, 'día', 'días')}.`,
  );
}

function alertaDeTope(datos: DatosAlertas): Alerta | null {
  const { topeSocios, uso } = datos;
  if (topeSocios === null || topeSocios <= 0) return null;
  if ((uso.sociosActivos * 100) / topeSocios < PORCENTAJE_CERCA_DEL_TOPE) return null;
  return alerta(
    'cerca_del_tope',
    'baja',
    `Tiene ${String(uso.sociosActivos)} de ${String(topeSocios)} socios de su plan.`,
  );
}

const ORDEN_GRAVEDAD: Record<GravedadAlerta, number> = { alta: 0, media: 1, baja: 2 };

/** Alertas de un gimnasio, de la más grave a la menos grave. */
export function alertasDeGimnasio(datos: DatosAlertas): Alerta[] {
  if (!datos.gimnasioActivo) return [];
  return [
    alertaDeAvisoPago(datos),
    alertaDeEstado(datos),
    alertaDeActividad(datos),
    alertaDeTope(datos),
  ]
    .filter((a): a is Alerta => a !== null)
    .sort((a, b) => ORDEN_GRAVEDAD[a.gravedad] - ORDEN_GRAVEDAD[b.gravedad]);
}

/** Convierte una fecha de la base (medianoche UTC) o nula. */
export function fechaOpcional(instante: Date | null): FechaISO | null {
  return instante === null ? null : dateAFecha(instante);
}

const cuando = (dias: number): string => {
  if (dias === 0) return 'hoy';
  return dias > 0 ? `en ${plural(dias, 'día', 'días')}` : `hace ${plural(-dias, 'día', 'días')}`;
};

/** Una línea para mostrar hasta cuándo está pagado (o por qué no lo está). */
export function describirVigencia(datos: {
  estado: EstadoSuscripcion;
  pruebaHasta: FechaISO | null;
  vigenteHasta: FechaISO | null;
  hoy: FechaISO;
}): string {
  const { estado, pruebaHasta, vigenteHasta, hoy } = datos;
  if (estado === 'en_prueba' && pruebaHasta !== null) {
    return `Prueba hasta el ${formatearFecha(pruebaHasta)} (${cuando(diferenciaEnDias(pruebaHasta, hoy))})`;
  }
  if ((estado === 'activa' || estado === 'por_vencer') && vigenteHasta !== null) {
    return `Pagado hasta el ${formatearFecha(vigenteHasta)} (${cuando(diferenciaEnDias(vigenteHasta, hoy))})`;
  }
  if (estado === 'vencida' && vigenteHasta !== null) {
    return `Venció el ${formatearFecha(vigenteHasta)} (${cuando(diferenciaEnDias(vigenteHasta, hoy))})`;
  }
  if (estado === 'suspendida') return 'Suspendida';
  if (estado === 'cancelada') return 'Cancelada';
  return 'Sin período pagado';
}
