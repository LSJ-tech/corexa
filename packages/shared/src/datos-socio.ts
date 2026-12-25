import { normalizarNombre } from './nombres.js';

/**
 * Comparación entre lo que envió el socio y su ficha ("Actualiza tus datos", diseño 2026-12-25).
 * La usan igual el panel, para mostrarla, y la API, para aplicarla.
 */

export const CAMPOS_DATOS = ['nombre', 'apellido', 'rut', 'telefono', 'email'] as const;
export type CampoDatos = (typeof CAMPOS_DATOS)[number];

export type EstadoDato = 'igual' | 'completa' | 'distinto';

export interface EnvioComparable {
  nombre: string;
  apellido: string;
  rut: string;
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

/**
 * Los permisos que da el envío: cada uno vale solo para el número o correo con que se marcó, así
 * que la ficha tiene que quedar con ese. Nunca quita un permiso.
 */
export function permisosNuevos(
  envio: EnvioComparable,
  fichaFinal: Pick<FichaComparable, 'telefono' | 'email'>,
): { whatsapp: boolean; correo: boolean } {
  return {
    whatsapp: envio.aceptaWhatsapp && fichaFinal.telefono === envio.telefono,
    correo: envio.aceptaCorreo && envio.email !== null && fichaFinal.email === envio.email,
  };
}
