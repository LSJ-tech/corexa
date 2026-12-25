import type { Registrar } from './ejecutar.js';

/** Lo que falló en una ejecución de la tarea, para el resumen al superadmin. */

/** El nombre de la tarea en `ejecuciones_job`. */
export const NOMBRE_JOB = 'recordatorios';

export interface FallaTarea {
  evento: string;
  gimnasioId: string | null;
  error: string | null;
}

export const MAX_FALLAS = 50;

const esFalla = (evento: string) => evento.startsWith('error_') || evento === 'sin_cupo';
const textoONulo = (valor: unknown) => (typeof valor === 'string' ? valor : null);

/** Envuelve `registrar`: los eventos `error_*` y `sin_cupo` quedan además en `fallas`, sin repetir. */
export function conFallas(registrar?: Registrar): { registrar: Registrar; fallas: FallaTarea[] } {
  const fallas: FallaTarea[] = [];
  const vistas = new Set<string>();
  const anotar: Registrar = (evento) => {
    registrar?.(evento);
    if (!esFalla(evento.evento) || fallas.length >= MAX_FALLAS) return;
    const { gimnasioId, error } = evento;
    const falla = {
      evento: evento.evento,
      gimnasioId: textoONulo(gimnasioId),
      error: textoONulo(error),
    };
    const clave = JSON.stringify(falla);
    if (vistas.has(clave)) return;
    vistas.add(clave);
    fallas.push(falla);
  };
  return { registrar: anotar, fallas };
}
