import { formatearFecha, hoyEnChile, ZONA_HORARIA_CHILE, type FechaISO } from './fechas.js';
import { agruparMiles } from './internos/miles.js';
import { formatearPesos } from './moneda.js';
import { normalizarNombre } from './nombres.js';
import type { DatosDePersona } from './parecidos.js';
import { diaDe } from './periodos.js';
import { deudaDeMembresia, type DuracionPlan } from './pagos.js';

/**
 * Comparación entre lo que envió el socio y su ficha ("Actualiza tus datos", diseño 2026-12-25).
 * La usan igual el panel, para mostrarla, y la API, para aplicarla.
 */

export const CAMPOS_DATOS = [
  'nombre',
  'apellido',
  'rut',
  'fechaNacimiento',
  'telefono',
  'email',
] as const;
export type CampoDatos = (typeof CAMPOS_DATOS)[number];

export type EstadoDato = 'igual' | 'completa' | 'distinto';

export interface EnvioComparable {
  nombre: string;
  apellido: string;
  rut: string;
  /** AAAA-MM-DD; nula en los envíos anteriores a que se pidiera. */
  fechaNacimiento: string | null;
  telefono: string;
  email: string | null;
  aceptaWhatsapp: boolean;
  aceptaCorreo: boolean;
}

export interface FichaComparable {
  nombre: string;
  /** Vacío si no lo tiene. */
  apellido: string;
  rut: string | null;
  /** Si está pendiente, `rut` no cuenta como un RUT. */
  rutPendiente?: boolean;
  fechaNacimiento: string | null;
  telefono: string | null;
  email: string | null;
}

/** Los nombres no difieren por mayúsculas, tildes ni espacios. */
const NOMBRES: ReadonlySet<CampoDatos> = new Set(['nombre', 'apellido']);

function estadoDe(campo: CampoDatos, enviado: string, actual: string | null): EstadoDato {
  if (actual === null || actual === '') return 'completa';
  const igual = NOMBRES.has(campo)
    ? normalizarNombre(enviado) === normalizarNombre(actual)
    : enviado === actual;
  return igual ? 'igual' : 'distinto';
}

/** Solo los campos que el socio envió. */
export function compararDatos(
  envio: EnvioComparable,
  ficha: FichaComparable,
): { campo: CampoDatos; estado: EstadoDato }[] {
  const actual = { ...ficha, rut: ficha.rutPendiente === true ? null : ficha.rut };
  return CAMPOS_DATOS.flatMap((campo) => {
    const enviado = envio[campo];
    return enviado === null ? [] : [{ campo, estado: estadoDe(campo, enviado, actual[campo]) }];
  });
}

/** Si los datos siguen siendo de la persona del envío: nombre, apellido, teléfono y correo. */
export function esLaDelEnvio(datos: DatosDePersona, envio: DatosDePersona): boolean {
  return (
    normalizarNombre(datos.nombre) === normalizarNombre(envio.nombre) &&
    normalizarNombre(datos.apellido) === normalizarNombre(envio.apellido) &&
    datos.telefono === envio.telefono &&
    datos.email === envio.email
  );
}

/**
 * Si el envío se marcó antes de la baja de ese canal (o en ese instante): entonces su casilla ya
 * no vale.
 */
export function anteriorALaBaja(
  enviadoEn: Date | string | undefined,
  bajaEn: Date | string | null | undefined,
): boolean {
  if (enviadoEn === undefined || bajaEn === undefined || bajaEn === null) return false;
  return new Date(enviadoEn).getTime() <= new Date(bajaEn).getTime();
}

/** La más reciente de dos bajas; la de la ficha y la del número, por ejemplo. */
export function bajaMasReciente<T extends Date | string>(
  a: T | null | undefined,
  b: T | null | undefined,
): T | null {
  if (a === null || a === undefined) return b ?? null;
  if (b === null || b === undefined) return a;
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}

/**
 * Los permisos que da el envío: cada uno vale solo para el número o correo con que se marcó, así
 * que la ficha tiene que quedar con ese. Nunca quita un permiso. Uno anterior a la baja de ese
 * canal no vale.
 */
export function permisosNuevos(
  envio: Pick<EnvioComparable, 'telefono' | 'email' | 'aceptaWhatsapp' | 'aceptaCorreo'> & {
    enviadoEn?: Date | string;
  },
  fichaFinal: Pick<FichaComparable, 'telefono' | 'email'> & {
    whatsappBajaEn?: Date | string | null;
    correoBajaEn?: Date | string | null;
  },
): { whatsapp: boolean; correo: boolean } {
  return {
    whatsapp:
      envio.aceptaWhatsapp &&
      fichaFinal.telefono === envio.telefono &&
      !anteriorALaBaja(envio.enviadoEn, fichaFinal.whatsappBajaEn),
    correo:
      envio.aceptaCorreo &&
      envio.email !== null &&
      fichaFinal.email === envio.email &&
      !anteriorALaBaja(envio.enviadoEn, fichaFinal.correoBajaEn),
  };
}

// --- Textos de "Datos por aprobar" --------------------------------------------

export function textoFichasPorCompletar(incompletas: number, activos: number): string {
  if (incompletas === 0) return 'Todas las fichas están completas.';
  const falta = incompletas === 1 ? 'Falta' : 'Faltan';
  const fichas = activos === 1 ? 'ficha' : 'fichas';
  return `${falta} ${agruparMiles(incompletas)} de ${agruparMiles(activos)} ${fichas} por completar`;
}

export function textoPorAprobar(envios: number): string {
  return `${agruparMiles(envios)} por aprobar`;
}

const horaDeChile = new Intl.DateTimeFormat('es-CL', {
  timeZone: ZONA_HORARIA_CHILE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Cuándo lo envió el socio, con el día y la hora de Chile. */
export function textoEnviado(enviadoEn: Date, ahora: Date): string {
  const dia = hoyEnChile(enviadoEn);
  const hora = horaDeChile.format(enviadoEn);
  return dia === hoyEnChile(ahora)
    ? `enviado hoy ${hora}`
    : `enviado el ${formatearFecha(dia)} ${hora}`;
}

/**
 * Cómo quedará quien recibe un plan al aprobar, con ese vencimiento: sin pagos ni precio
 * especial, y con el día de pago igual al del vencimiento, como lo guarda la API.
 */
export function textoDeudaAlAprobar(p: {
  vencimiento: FechaISO;
  hoy: FechaISO;
  plan: DuracionPlan & { precio: number };
}): string {
  const { periodos, total } = deudaDeMembresia({
    vencimiento: p.vencimiento,
    hoy: p.hoy,
    plan: p.plan,
    diaPago: diaDe(p.vencimiento),
    estado: null,
    precioPlan: p.plan.precio,
    precioEspecial: null,
  });
  if (periodos === 0) return 'Queda al día';
  // Solo en un plan mensual los periodos son meses.
  if (p.plan.duracionMeses !== 1) return `Queda debiendo: ${formatearPesos(total)}`;
  const meses = periodos === 1 ? '1 mes' : `${String(periodos)} meses`;
  return `Queda debiendo ${meses}: ${formatearPesos(total)}`;
}
