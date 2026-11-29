import type { AlertaAsistencia, OrigenAsistencia } from '@corexa/shared';

export const TEXTO_ALERTA: Record<AlertaAsistencia, string> = {
  con_deuda: 'Con deuda',
  congelado: 'Congelado',
  sin_plan: 'Sin plan',
  inactivo: 'Inactivo',
};

export const TEXTO_ORIGEN: Record<OrigenAsistencia, string> = {
  tablet: 'Tablet',
  recepcion: 'Recepción',
  cartel: 'Cartel',
};

/** Hora de Chile de un instante, "18:05". */
export function horaChile(iso: string): string {
  return new Date(iso).toLocaleTimeString('es-CL', {
    timeZone: 'America/Santiago',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** Guarda en el equipo un archivo que llegó de la API. */
export function guardarArchivo(archivo: Blob, nombre: string): void {
  const url = URL.createObjectURL(archivo);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  enlace.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
