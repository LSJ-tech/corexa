import {
  dateAFecha,
  deudaDeMembresia,
  diaDe,
  hoyEnChile,
  type DeudaMembresia,
  type EstadoCobranza,
  type FechaISO,
} from '@corexa/shared';

/**
 * Las columnas que hacen falta para saber cuánto debe una membresía. Las consultas SQL las
 * traen tal cual (con estos alias) y la cuenta se hace aquí, con la misma función que usa el
 * panel: así la SQL no repite una regla de fechas que ya existe en `packages/shared`.
 */
export interface FilaDeuda {
  vencimiento: Date;
  diaPago: number | null;
  duracionDias: number;
  duracionMeses: number | null;
  precioPlan: number;
  precioEspecial: number | null;
  estado: EstadoCobranza | null;
}

/** Lo que debe la membresía hoy y lo que cuesta ponerla al día. */
export function deudaDeFila(fila: FilaDeuda, hoy: FechaISO = hoyEnChile()): DeudaMembresia {
  const vencimiento = dateAFecha(fila.vencimiento);
  return deudaDeMembresia({
    vencimiento,
    hoy,
    plan: { duracionDias: fila.duracionDias, duracionMeses: fila.duracionMeses },
    diaPago: fila.diaPago ?? diaDe(vencimiento),
    estado: fila.estado,
    precioPlan: fila.precioPlan,
    precioEspecial: fila.precioEspecial,
  });
}
