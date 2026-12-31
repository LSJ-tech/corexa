import type { FechaISO } from './fechas.js';

/**
 * Quién es menor de edad (diseño 2026-12-31). Se calcula siempre con la fecha de nacimiento y el
 * día de Chile; nunca se guarda.
 */

export const EDAD_MAYOR = 18;

/** Años cumplidos. Quien nació un 29 de febrero cumple el 1 de marzo en un año no bisiesto. */
export function edadEn(nacimiento: FechaISO, hoy: FechaISO): number {
  const anios = Number(hoy.slice(0, 4)) - Number(nacimiento.slice(0, 4));
  // Comparar "MM-DD" como texto deja el 29-02 después del 28-02 y antes del 01-03.
  return hoy.slice(5) < nacimiento.slice(5) ? anios - 1 : anios;
}

/** Sin fecha no se sabe: no se marca como menor. */
export function esMenorDeEdad(nacimiento: FechaISO | null, hoy: FechaISO): boolean {
  return nacimiento !== null && edadEn(nacimiento, hoy) < EDAD_MAYOR;
}

/** La fecha de nacimiento más reciente que ya es mayor de edad: el límite para filtrar. */
export function ultimoNacimientoMayor(hoy: FechaISO): FechaISO {
  const anio = String(Number(hoy.slice(0, 4)) - EDAD_MAYOR);
  // Dieciocho años antes de un año bisiesto nunca hay 29 de febrero.
  const dia = hoy.slice(5) === '02-29' ? '02-28' : hoy.slice(5);
  return `${anio}-${dia}` as FechaISO;
}

export function textoEdad(nacimiento: FechaISO, hoy: FechaISO): string {
  const anios = edadEn(nacimiento, hoy);
  return anios === 1 ? '1 año' : `${String(anios)} años`;
}

// --- El adulto autoriza los datos de un menor (diseño 2026-12-31) ---------------

export const RELACIONES = ['mama', 'papa', 'tutor'] as const;
export type Relacion = (typeof RELACIONES)[number];
export const TEXTO_RELACION: Record<Relacion, string> = {
  mama: 'Mamá',
  papa: 'Papá',
  tutor: 'Tutor o tutora',
};

/** `vencida` y `bloqueada` son peticiones pendientes que ya no se pueden responder. */
export const ESTADOS_AUTORIZACION = [
  'pendiente',
  'vencida',
  'bloqueada',
  'aceptada',
  'rechazada',
] as const;
export type EstadoAutorizacion = (typeof ESTADOS_AUTORIZACION)[number];

/** Cómo autorizó: con el enlace del correo o en persona. */
export const VIAS_AUTORIZACION = ['enlace', 'recepcion'] as const;
export type ViaAutorizacion = (typeof VIAS_AUTORIZACION)[number];

export const DIAS_ENLACE_AUTORIZACION = 7;
export const MAXIMO_RUT_EQUIVOCADOS = 5;

export const MENSAJE_AVISO_MENOR =
  'Tienes menos de 18 años: un adulto debe autorizar que el gimnasio guarde tus datos.';
export const AYUDA_CORREO_ADULTO = 'Le enviaremos un enlace para que autorice.';
export const MENSAJE_DATOS_ENVIADOS_MENOR =
  'Listo. Le enviaremos un correo a tu mamá, papá o tutor para que autorice.';
export const MENSAJE_RUT_NO_COINCIDE = 'Ese RUT no coincide. Revísalo e intenta de nuevo.';
export const MENSAJE_ENLACE_NO_DISPONIBLE =
  'Este enlace ya no está disponible. Pide uno nuevo en recepción.';
export const MENSAJE_FALTA_AUTORIZACION = 'Falta que su mamá, papá o tutor autorice estos datos.';

export const MENSAJE_CORREO_DEL_ADULTO = 'Escribe el correo de tu mamá, papá o tutor, no el tuyo.';
/** El mismo, cuando lo escribe recepción. */
export const MENSAJE_CORREO_DEL_ADULTO_EN_RECEPCION =
  'Escribe el correo de su mamá, papá o tutor, no el del menor.';

/** La versión del texto que se guarda con cada autorización. Cambiar el texto la cambia. */
export const VERSION_AUTORIZACION_DATOS = '2026-12-31';

/** Lo que el adulto acepta, en párrafos. Aprobado por el usuario el 2026-12-31. */
export function textoAutorizacionDatos({
  menor,
  gimnasio,
}: Readonly<{ menor: string; gimnasio: string }>): string[] {
  return [
    `Autorizo a que ${gimnasio} guarde y use los datos de ${menor} que aparecen en esta página para administrar su membresía, como explica su aviso de privacidad.`,
    'El gimnasio guardará mi nombre, mi RUT, mi correo y la fecha para dejar constancia de esta autorización. Puedo retirarla cuando quiera en recepción.',
  ];
}
