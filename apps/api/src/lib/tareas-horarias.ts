import type { FallaPurga, RegistrarPurga } from '../modules/purgas/purgar.js';

const CADA_HORA = 60 * 60 * 1000;

export interface DependenciasTareasHorarias {
  purgar: (registrar: RegistrarPurga) => Promise<FallaPurga[]>;
  revisarAlertas: () => Promise<void>;
  registro: {
    info: (datos: object, mensaje: string) => void;
    error: (datos: object, mensaje: string) => void;
  };
}

export interface TareasHorarias {
  /** Hace la primera pasada y deja programada una cada hora. */
  iniciar(): void;
  correr(): Promise<void>;
  detener(): void;
}

/**
 * Lo que el servidor hace solo cada hora. El borrado automático de datos que cumplieron su plazo
 * también lo hace la tarea programada, pero esto cubre el tiempo en que no esté encendida: los
 * datos de un socio eliminado no pueden quedar más de 7 días (vencen a los 7 días menos 1 hora).
 */
export function crearTareasHorarias({
  purgar,
  revisarAlertas,
  registro,
}: DependenciasTareasHorarias): TareasHorarias {
  let temporizador: NodeJS.Timeout | undefined;

  async function purgarDatos(): Promise<void> {
    const fallas = await purgar((evento) => {
      registro.info(evento, 'borrado automático');
    });
    for (const falla of fallas) registro.error(falla, 'no se pudo completar una purga');
  }

  // Ninguna de las dos lanza: una falla en una no impide la otra.
  async function correr(): Promise<void> {
    await Promise.all([purgarDatos(), revisarAlertas()]);
  }

  return {
    iniciar() {
      temporizador = setInterval(() => void correr(), CADA_HORA);
      temporizador.unref();
      void correr();
    },
    correr,
    detener() {
      clearInterval(temporizador);
    },
  };
}
