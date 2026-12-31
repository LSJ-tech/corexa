import { diferenciaEnDias, sumarDias, type FechaISO } from './fechas.js';
import { diaDe, sumarMesesConDia } from './periodos.js';
import { diaPagoPara, periodosAdeudados, type DuracionPlan } from './pagos.js';

/**
 * Cambios de vencimiento sin un pago (diseño 2026-12-30): no cobrar lo que el socio no vino, o
 * corregir la fecha. La pantalla y la API usan este cálculo para que den lo mismo.
 */

/** Hasta dónde, contado desde hoy, se puede dejar un vencimiento. */
export const MESES_MAXIMOS_ADELANTE = 12;

export type AjustePedido =
  | { tipo: 'meses'; meses: number }
  | { tipo: 'dias'; desde: FechaISO; hasta: FechaISO }
  | { tipo: 'fecha'; vencimiento: FechaISO };

export interface MembresiaAjustable {
  plan: DuracionPlan;
  inicio: FechaISO;
  vencimiento: FechaISO;
  diaPago: number | null;
  congelada: boolean;
}

interface Tramo {
  desde: FechaISO;
  hasta: FechaISO;
}

type CampoConError = 'meses' | 'desde' | 'hasta' | 'vencimiento';

type Rechazo = { ok: false; campo: CampoConError; mensaje: string };

export type PrevisionDeAjuste =
  | {
      ok: true;
      vencimiento: FechaISO;
      diaPago: number;
      /** Días que se corre; negativo hacia atrás. */
      dias: number;
      /** Lo que se deja de cobrar; null si la fecha va hacia atrás. */
      tramo: Tramo | null;
      /** Periodos que quedará debiendo. */
      periodos: number;
    }
  | Rechazo;

/** La fecha que resulta de un pedido, antes de revisar los límites comunes. */
interface FechaPedida {
  ok: true;
  vencimiento: FechaISO;
  diaPago: number;
  tramo: Tramo | null;
  /** Dónde se muestra el error si la fecha queda fuera de los límites. */
  campo: CampoConError;
}

const CAMPO_DE_CADA_AJUSTE = { meses: 'meses', dias: 'desde', fecha: 'vencimiento' } as const;

const rechazo = (campo: CampoConError, mensaje: string): Rechazo => ({
  ok: false,
  campo,
  mensaje,
});

const diaPagoDe = (m: MembresiaAjustable): number => m.diaPago ?? diaDe(m.vencimiento);

/** Los meses ya empezados sin pagar, del más antiguo al más nuevo. Vacío si no debe o el plan es por días. */
export function mesesSinPagar(m: MembresiaAjustable, hoy: FechaISO): Tramo[] {
  if (m.congelada || !m.plan.duracionMeses) return [];
  const diaPago = diaPagoDe(m);
  // Se cuentan de a uno también en un plan trimestral: se deja sin cobrar solo lo que no vino.
  const cantidad = periodosAdeudados({
    vencimiento: m.vencimiento,
    hoy,
    plan: { duracionDias: m.plan.duracionDias, duracionMeses: 1 },
    diaPago,
  });
  const corte = (meses: number) =>
    meses === 0 ? m.vencimiento : sumarMesesConDia(m.vencimiento, meses, diaPago);
  return Array.from({ length: cantidad }, (_, i) => ({ desde: corte(i), hasta: corte(i + 1) }));
}

function sinCobrarMeses(
  m: MembresiaAjustable,
  hoy: FechaISO,
  meses: number,
): FechaPedida | Rechazo {
  if (!m.plan.duracionMeses) {
    return rechazo('meses', 'En un plan por días no hay meses que marcar: indica desde y hasta.');
  }
  const debidos = mesesSinPagar(m, hoy).length;
  if (debidos === 0) return rechazo('meses', 'No debe meses que se puedan dejar sin cobrar.');
  if (!Number.isInteger(meses) || meses < 1 || meses > debidos) {
    return rechazo('meses', `Elige entre 1 y ${debidos} meses.`);
  }
  const diaPago = diaPagoDe(m);
  const vencimiento = sumarMesesConDia(m.vencimiento, meses, diaPago);
  const tramo = { desde: m.vencimiento, hasta: vencimiento };
  return { ok: true, vencimiento, diaPago, tramo, campo: 'meses' };
}

function sinCobrarDias(
  m: MembresiaAjustable,
  hoy: FechaISO,
  { desde, hasta }: Tramo,
): FechaPedida | Rechazo {
  if (m.plan.duracionMeses) {
    return rechazo('desde', 'En un plan por meses elige los meses que no se cobran.');
  }
  if (hoy <= m.vencimiento) return rechazo('desde', 'El plan no está vencido.');
  // Los días anteriores al vencimiento ya están pagados: devolverlos es corregir la fecha.
  if (desde < m.vencimiento) {
    return rechazo('desde', 'No puede ser anterior al vencimiento: esos días ya están pagados.');
  }
  if (hasta <= desde) return rechazo('hasta', 'Debe ser posterior a la fecha "desde".');
  if (hasta > hoy) return rechazo('hasta', 'No puede ser una fecha futura.');
  const vencimiento = sumarDias(m.vencimiento, diferenciaEnDias(hasta, desde));
  return {
    ok: true,
    vencimiento,
    diaPago: diaPagoPara(m.plan, diaDe(vencimiento), vencimiento),
    tramo: { desde, hasta },
    campo: 'hasta',
  };
}

function conOtraFecha(m: MembresiaAjustable, vencimiento: FechaISO): FechaPedida | Rechazo {
  if (vencimiento === m.vencimiento) return rechazo('vencimiento', 'No hay cambios para guardar.');
  const tramo = vencimiento > m.vencimiento ? { desde: m.vencimiento, hasta: vencimiento } : null;
  return { ok: true, vencimiento, diaPago: diaDe(vencimiento), tramo, campo: 'vencimiento' };
}

function fechaPedida(
  m: MembresiaAjustable,
  hoy: FechaISO,
  ajuste: AjustePedido,
): FechaPedida | Rechazo {
  switch (ajuste.tipo) {
    case 'meses':
      return sinCobrarMeses(m, hoy, ajuste.meses);
    case 'dias':
      return sinCobrarDias(m, hoy, ajuste);
    case 'fecha':
      return conOtraFecha(m, ajuste.vencimiento);
  }
}

/** Cómo queda una membresía con el ajuste pedido, o por qué no se puede. */
export function previsionDeAjuste(p: {
  hoy: FechaISO;
  membresia: MembresiaAjustable;
  ajuste: AjustePedido;
}): PrevisionDeAjuste {
  const { hoy, membresia, ajuste } = p;
  if (membresia.congelada) {
    return rechazo(
      CAMPO_DE_CADA_AJUSTE[ajuste.tipo],
      'La membresía está congelada. Reactívala antes de continuar.',
    );
  }
  const pedida = fechaPedida(membresia, hoy, ajuste);
  if (!pedida.ok) return pedida;

  const { vencimiento, diaPago, tramo, campo } = pedida;
  if (vencimiento < membresia.inicio) {
    return rechazo(campo, 'El vencimiento no puede ser anterior al inicio del plan.');
  }
  if (vencimiento > sumarMesesConDia(hoy, MESES_MAXIMOS_ADELANTE, diaDe(hoy))) {
    return rechazo(
      campo,
      `El vencimiento no puede quedar a más de ${MESES_MAXIMOS_ADELANTE} meses de hoy.`,
    );
  }
  return {
    ok: true,
    vencimiento,
    diaPago,
    dias: diferenciaEnDias(vencimiento, membresia.vencimiento),
    tramo,
    periodos: periodosAdeudados({ vencimiento, hoy, plan: membresia.plan, diaPago }),
  };
}
