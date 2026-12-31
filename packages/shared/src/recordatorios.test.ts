import { describe, expect, it } from 'vitest';
import { parsearFechaISO, sumarDias, type FechaISO } from './fechas.js';
import {
  avisoQueCorresponde,
  DIAS_ENTRE_AVISOS_DE_DEUDA,
  DIAS_ENTRE_AVISOS_MOROSO,
  enVentanaDeEnvio,
  esRefuerzo,
  MAX_AVISOS_MOROSO,
  refuerzoQueCorresponde,
  respetaSeparacion,
  TIPOS_AVISO,
  TIPOS_REFUERZO,
  type AvisoDelCiclo,
  type AvisoEnviado,
} from './recordatorios.js';

const vencimiento = parsearFechaISO('2026-03-15') as FechaISO;

/** El aviso que toca cuando faltan `d` días para vencer (negativo: ya venció). */
function aviso(
  d: number,
  enviados: AvisoEnviado[] = [],
  dias: { diasAviso?: number; diasGracia?: number } = {},
) {
  return avisoQueCorresponde({
    vencimiento,
    hoy: sumarDias(vencimiento, -d),
    diasAviso: dias.diasAviso ?? 3,
    diasGracia: dias.diasGracia ?? 5,
    enviados,
  });
}

/** Un aviso enviado cuando faltaban `d` días para vencer. */
function enviado(tipo: AvisoEnviado['tipo'], d: number): AvisoEnviado {
  return { tipo, fecha: sumarDias(vencimiento, -d) };
}

describe('constantes', () => {
  it('define los tipos de aviso y los límites del moroso', () => {
    expect(TIPOS_AVISO).toEqual([
      'preventivo',
      'vencido',
      'moroso',
      'pago_recibido',
      'refuerzo_vence_hoy',
      'refuerzo_pendiente',
    ]);
    expect(MAX_AVISOS_MOROSO).toBe(3);
    expect(DIAS_ENTRE_AVISOS_MOROSO).toBe(7);
    expect(DIAS_ENTRE_AVISOS_DE_DEUDA).toBe(3);
  });
});

describe('aviso preventivo', () => {
  it('no sale antes de la ventana de aviso', () => {
    expect(aviso(4)).toBeNull();
  });

  it.each([3, 2, 1, 0])('sale cuando faltan %i días (recupera días sin ejecución)', (d) => {
    expect(aviso(d)).toEqual({ tipo: 'preventivo', numero: 1 });
  });

  it('es uno por ciclo', () => {
    expect(aviso(2, [enviado('preventivo', 3)])).toBeNull();
  });

  it('un pago_recibido del ciclo no lo bloquea', () => {
    expect(aviso(3, [enviado('pago_recibido', 20)])).toEqual({ tipo: 'preventivo', numero: 1 });
  });
});

describe('aviso de plan vencido', () => {
  it('sale el día siguiente al vencimiento', () => {
    expect(aviso(-1, [enviado('preventivo', 3)])).toEqual({ tipo: 'vencido', numero: 1 });
  });

  it('se recupera mientras el socio siga vencido (hasta el último día de gracia)', () => {
    expect(aviso(-5)).toEqual({ tipo: 'vencido', numero: 1 });
  });

  it('es uno por ciclo', () => {
    expect(aviso(-2, [enviado('vencido', -1)])).toBeNull();
    expect(aviso(-5, [enviado('vencido', -1)])).toBeNull();
  });

  it('con diasGracia = 0 sale en d = −1', () => {
    expect(aviso(-1, [], { diasGracia: 0 })).toEqual({ tipo: 'vencido', numero: 1 });
  });

  it('con diasGracia = 0 no manda además el de moroso el mismo día', () => {
    expect(aviso(-1, [enviado('vencido', -1)], { diasGracia: 0 })).toBeNull();
  });

  it('con diasGracia = 0 desde d = −2 ya es moroso', () => {
    expect(aviso(-2, [], { diasGracia: 0 })).toEqual({ tipo: 'moroso', numero: 1 });
  });
});

describe('separación entre avisos de deuda (Ley 21.320: al menos dos días)', () => {
  const vencido = [enviado('vencido', -1)];

  it.each([0, 1, 2])('con %i días de gracia el moroso espera dos días completos', (diasGracia) => {
    expect(aviso(-2, vencido, { diasGracia })).toBeNull();
    expect(aviso(-3, vencido, { diasGracia })).toBeNull();
    expect(aviso(-4, vencido, { diasGracia })).toEqual({ tipo: 'moroso', numero: 1 });
  });

  it('con 3 días de gracia o más no cambia nada: sale el primer día moroso', () => {
    expect(aviso(-4, vencido, { diasGracia: 3 })).toEqual({ tipo: 'moroso', numero: 1 });
  });

  it('también espera si el de vencido salió atrasado, al final de la gracia', () => {
    const atrasado = [enviado('vencido', -5)];
    expect(aviso(-6, atrasado)).toBeNull();
    expect(aviso(-7, atrasado)).toBeNull();
    expect(aviso(-8, atrasado)).toEqual({ tipo: 'moroso', numero: 1 });
  });

  it('si suben los días de gracia, el de vencido espera al moroso que ya salió', () => {
    const moroso = [enviado('moroso', -2)];
    expect(aviso(-3, moroso)).toBeNull();
    expect(aviso(-5, moroso)).toEqual({ tipo: 'vencido', numero: 1 });
  });

  it('el preventivo no cuenta: todavía no hay deuda', () => {
    expect(aviso(-1, [enviado('preventivo', 0)])).toEqual({ tipo: 'vencido', numero: 1 });
  });
});

describe('aviso de moroso', () => {
  it('sale el primer día después de la gracia', () => {
    expect(aviso(-6, [enviado('vencido', -1)])).toEqual({ tipo: 'moroso', numero: 1 });
  });

  it('el segundo sale al día 7 desde el anterior, no al 6', () => {
    const primero = [enviado('moroso', -6)];
    expect(aviso(-12, primero)).toBeNull();
    expect(aviso(-13, primero)).toEqual({ tipo: 'moroso', numero: 2 });
  });

  it('cuenta desde el último moroso, aunque venga desordenado', () => {
    const dos = [enviado('moroso', -13), enviado('moroso', -6)];
    expect(aviso(-19, dos)).toBeNull();
    expect(aviso(-20, dos)).toEqual({ tipo: 'moroso', numero: 3 });
  });

  it('tiene un máximo de 3 por ciclo', () => {
    const tres = [enviado('moroso', -6), enviado('moroso', -13), enviado('moroso', -20)];
    expect(aviso(-27, tres)).toBeNull();
    expect(aviso(-200, tres)).toBeNull();
  });

  it('rechaza días de aviso o de gracia inválidos', () => {
    expect(() => aviso(-1, [], { diasGracia: -1 })).toThrow(RangeError);
    expect(() => aviso(1, [], { diasAviso: 1.5 })).toThrow(RangeError);
  });
});

/** Un aviso del ciclo enviado `n` días después del vencimiento (negativo: antes). */
function delCiclo(tipo: AvisoDelCiclo['tipo'], n: number, llego = true): AvisoDelCiclo {
  return { tipo, fecha: sumarDias(vencimiento, n), llego };
}

/** El refuerzo que toca `n` días después del vencimiento. */
function refuerzo(n: number, avisos: AvisoDelCiclo[] = [], diasGracia = 5, diasAviso = 3) {
  return refuerzoQueCorresponde({
    vencimiento,
    hoy: sumarDias(vencimiento, n),
    diasAviso,
    diasGracia,
    avisos,
  });
}

interface Simulacion {
  diasGracia: number;
  diasAviso?: number;
  sinTarea?: number;
  conWhatsapp?: boolean;
}

/** Corre la tarea una vez al día, del −10 al 60: primero el correo y, si no hay, el refuerzo. */
function simular({ diasGracia, diasAviso = 3, sinTarea, conWhatsapp = true }: Simulacion) {
  const avisos: AvisoDelCiclo[] = [];
  const salidas: { tipo: AvisoDelCiclo['tipo']; n: number }[] = [];
  for (let n = -10; n <= 60; n += 1) {
    if (n === sinTarea) continue;
    const hoy = sumarDias(vencimiento, n);
    const base = { vencimiento, hoy, diasAviso, diasGracia };
    const tipo =
      avisoQueCorresponde({ ...base, enviados: avisos })?.tipo ??
      (conWhatsapp ? refuerzoQueCorresponde({ ...base, avisos }) : null);
    if (tipo === null) continue;
    avisos.push({ tipo, fecha: hoy, llego: true });
    salidas.push({ tipo, n });
  }
  return salidas;
}

const SIGLAS: Record<AvisoDelCiclo['tipo'], string> = {
  preventivo: 'P',
  vencido: 'V',
  moroso: 'M',
  pago_recibido: 'R',
  refuerzo_vence_hoy: 'H',
  refuerzo_pendiente: 'W',
};

function calendario(salidas: ReturnType<typeof simular>): string {
  return salidas.map(({ tipo, n }) => `${SIGLAS[tipo]}${n < 0 ? n : `+${n}`}`).join(' ');
}

const GRACIAS = Array.from({ length: 31 }, (_, g) => g);
const DIAS_SIN_TAREA = Array.from({ length: 16 }, (_, i) => i - 3);

describe('tipos de refuerzo', () => {
  it('son dos y no se confunden con los avisos', () => {
    expect(TIPOS_REFUERZO).toEqual(['refuerzo_vence_hoy', 'refuerzo_pendiente']);
    expect(TIPOS_REFUERZO.every(esRefuerzo)).toBe(true);
    expect(TIPOS_AVISO.filter(esRefuerzo)).toEqual([...TIPOS_REFUERZO]);
  });
});

describe('respetaSeparacion', () => {
  const hoy = sumarDias(vencimiento, 10);
  const respeta = (...avisos: AvisoDelCiclo[]) => respetaSeparacion(hoy, avisos);

  it.each(['vencido', 'moroso', 'refuerzo_pendiente'] as const)(
    'pide 3 días desde un %s',
    (tipo) => {
      expect(respeta(delCiclo(tipo, 8))).toBe(false);
      expect(respeta(delCiclo(tipo, 7))).toBe(true);
    },
  );

  it('no deja pasar de 2 avisos de deuda en 7 días', () => {
    expect(respeta(delCiclo('vencido', 4), delCiclo('moroso', 7))).toBe(false);
    expect(respeta(delCiclo('vencido', 3), delCiclo('moroso', 7))).toBe(true);
  });

  it('no cuenta los avisos que no son de deuda', () => {
    expect(
      respeta(
        delCiclo('preventivo', 10),
        delCiclo('refuerzo_vence_hoy', 10),
        delCiclo('pago_recibido', 10),
      ),
    ).toBe(true);
  });
});

describe('calendario con los refuerzos (3 días de aviso)', () => {
  const esperado = (deuda: string) => `P-3 H+0 ${deuda}`;

  it.each([0, 1, 2, 3])('con %i días de gracia', (diasGracia) => {
    expect(calendario(simular({ diasGracia }))).toBe(esperado('V+1 M+4 W+8 M+11 M+18'));
  });

  it.each([
    [4, 'V+1 M+5 W+8 M+12 M+19'],
    [5, 'V+1 M+6 W+9 M+13 M+20'],
  ])('con %i días de gracia', (diasGracia, deuda) => {
    expect(calendario(simular({ diasGracia }))).toBe(esperado(deuda));
  });

  it.each([6, 7, 8, 30])('con %i días de gracia', (g) => {
    const deuda = `V+1 M+${g + 1} W+${g + 4} M+${g + 8} M+${g + 15}`;
    expect(calendario(simular({ diasGracia: g }))).toBe(esperado(deuda));
  });

  it.each(GRACIAS)('con %i días de gracia los correos no cambian de fecha', (diasGracia) => {
    const correos = (conWhatsapp: boolean) =>
      simular({ diasGracia, conWhatsapp }).filter(({ tipo }) => !esRefuerzo(tipo));
    expect(correos(true)).toEqual(correos(false));
  });
});

describe('límite de cobranza aunque la tarea no corra algún día', () => {
  const DEUDA: ReadonlySet<string> = new Set(['vencido', 'moroso', 'refuerzo_pendiente']);

  it.each(GRACIAS)('con %i días de gracia', (diasGracia) => {
    for (const sinTarea of DIAS_SIN_TAREA) {
      const salidas = simular({ diasGracia, sinTarea });
      const caso = `sin tarea el día ${sinTarea}: ${calendario(salidas)}`;
      const dias = salidas.map(({ n }) => n);
      expect(new Set(dias).size, caso).toBe(dias.length);

      const deuda = salidas.filter(({ tipo }) => DEUDA.has(tipo)).map(({ n }) => n);
      deuda.forEach((n, i) => {
        const anterior = deuda[i - 1] ?? -Infinity;
        const dosAntes = deuda[i - 2] ?? -Infinity;
        expect(n - anterior, caso).toBeGreaterThanOrEqual(DIAS_ENTRE_AVISOS_DE_DEUDA);
        expect(n - dosAntes, caso).toBeGreaterThanOrEqual(7);
      });

      for (const tipo of TIPOS_REFUERZO) {
        expect(salidas.filter((s) => s.tipo === tipo).length, caso).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('refuerzo del día del vencimiento', () => {
  it('sale solo el día en que vence', () => {
    expect(refuerzo(-1)).toBeNull();
    expect(refuerzo(0)).toBe('refuerzo_vence_hoy');
    expect(refuerzo(1)).toBeNull();
  });

  it('no se repite, aunque no haya llegado', () => {
    expect(refuerzo(0, [delCiclo('refuerzo_vence_hoy', 0, false)])).toBeNull();
  });

  it('con diasAviso = 0 ese día sale el correo y no el WhatsApp', () => {
    const salidas = simular({ diasGracia: 5, diasAviso: 0 });
    expect(calendario(salidas)).toBe('P+0 V+1 M+6 W+9 M+13 M+20');
  });
});

describe('refuerzo de renovación pendiente', () => {
  const vencido = delCiclo('vencido', 1);
  const primero = delCiclo('moroso', 6);

  it('espera 3 días desde el primer correo de moroso', () => {
    expect(refuerzo(8, [vencido, primero])).toBeNull();
    expect(refuerzo(9, [vencido, primero])).toBe('refuerzo_pendiente');
  });

  it('no sale si no hay correo de moroso', () => {
    expect(refuerzo(9, [vencido])).toBeNull();
  });

  it('no sale si ya van dos correos de moroso', () => {
    expect(refuerzo(16, [vencido, primero, delCiclo('moroso', 13)])).toBeNull();
  });

  it('no se repite, aunque no haya llegado', () => {
    const enviados = [vencido, primero, delCiclo('refuerzo_pendiente', 9, false)];
    expect(refuerzo(12, enviados)).toBeNull();
  });

  it('solo sale si el socio sigue moroso', () => {
    expect(refuerzo(9, [vencido, primero], 30)).toBeNull();
  });

  it('un correo de moroso que no salió igual le abre el turno', () => {
    expect(refuerzo(9, [vencido, delCiclo('moroso', 6, false)])).toBe('refuerzo_pendiente');
  });

  it('un aviso de hoy lo bloquea solo si llegó o pudo llegar', () => {
    const comprobante = (llego: boolean) => [primero, delCiclo('pago_recibido', 9, llego)];
    expect(refuerzo(9, comprobante(true))).toBeNull();
    expect(refuerzo(9, comprobante(false))).toBe('refuerzo_pendiente');
  });

  it('un WhatsApp atrasado hace esperar al segundo correo de moroso', () => {
    const atrasado = [vencido, primero, delCiclo('refuerzo_pendiente', 12)];
    expect(refuerzo(12, [vencido, primero])).toBe('refuerzo_pendiente');
    expect(aviso(-13, atrasado)).toBeNull();
    expect(aviso(-14, atrasado)).toBeNull();
    expect(aviso(-15, atrasado)).toEqual({ tipo: 'moroso', numero: 2 });
  });
});

describe('avisos que llegaron por otro vencimiento', () => {
  /** Moroso del ciclo actual (d = −10) con avisos de otro ciclo de hace `hace` días. */
  const hoy = sumarDias(vencimiento, 10);
  const otro = (tipo: AvisoEnviado['tipo'], hace: number): AvisoEnviado => ({
    tipo,
    fecha: sumarDias(hoy, -hace),
  });
  const base = { vencimiento, hoy, diasAviso: 3, diasGracia: 5 };
  const moroso = (...deOtrosCiclos: AvisoEnviado[]) =>
    avisoQueCorresponde({ ...base, enviados: [], deOtrosCiclos });

  it.each([1, 2])('el moroso espera si salió uno hace %i día(s)', (hace) => {
    expect(moroso(otro('moroso', hace))).toBeNull();
  });

  it('a los 3 días sale, con el número 1 del ciclo nuevo', () => {
    expect(moroso(otro('moroso', 3))).toEqual({ tipo: 'moroso', numero: 1 });
  });

  it('dos en 7 días bloquean aunque el último sea de hace 3', () => {
    expect(moroso(otro('moroso', 6), otro('vencido', 3))).toBeNull();
  });

  it('no cuentan para el máximo ni para los 7 días entre morosos', () => {
    const viejos = [otro('moroso', 24), otro('moroso', 17), otro('moroso', 4)];
    expect(moroso(...viejos)).toEqual({ tipo: 'moroso', numero: 1 });
  });

  it('el de plan vencido también espera, y no cuenta como ya enviado', () => {
    const ayer = { ...base, hoy: sumarDias(vencimiento, 1), enviados: [] };
    const haceDosDias = sumarDias(vencimiento, -1);
    expect(
      avisoQueCorresponde({ ...ayer, deOtrosCiclos: [{ tipo: 'moroso', fecha: haceDosDias }] }),
    ).toBeNull();
    expect(
      avisoQueCorresponde({
        ...ayer,
        deOtrosCiclos: [{ tipo: 'vencido', fecha: sumarDias(vencimiento, -20) }],
      }),
    ).toEqual({ tipo: 'vencido', numero: 1 });
  });

  it('un preventivo de otro ciclo no bloquea la separación de deuda', () => {
    expect(moroso(otro('preventivo', 1))).toEqual({ tipo: 'moroso', numero: 1 });
  });

  const primerMoroso: AvisoDelCiclo = { tipo: 'moroso', fecha: sumarDias(hoy, -3), llego: true };
  const whatsapp = (...deOtrosCiclos: AvisoEnviado[]) =>
    refuerzoQueCorresponde({ ...base, avisos: [primerMoroso], deOtrosCiclos });

  it('el refuerzo no sale si hoy llegó uno de otro ciclo, ni siquiera de vencimiento', () => {
    expect(whatsapp()).toBe('refuerzo_pendiente');
    expect(whatsapp(otro('preventivo', 0))).toBeNull();
    expect(whatsapp(otro('pago_recibido', 0))).toBeNull();
  });

  it('el refuerzo pendiente espera 3 días desde un aviso de deuda de otro ciclo', () => {
    expect(whatsapp(otro('moroso', 2))).toBeNull();
    expect(whatsapp(otro('moroso', 8))).toBe('refuerzo_pendiente');
  });

  it('un moroso de otro ciclo no hace de primer moroso del refuerzo', () => {
    const deOtrosCiclos = [otro('moroso', 3)];
    expect(refuerzoQueCorresponde({ ...base, avisos: [], deOtrosCiclos })).toBeNull();
  });
});

describe('enVentanaDeEnvio (09:00 a 20:59 en America/Santiago)', () => {
  // Enero: horario de verano (UTC−3). Julio: horario de invierno (UTC−4).
  it.each([
    ['2026-01-15T08:59:00-03:00', false],
    ['2026-01-15T09:00:00-03:00', true],
    ['2026-01-15T20:59:59-03:00', true],
    ['2026-01-15T21:00:00-03:00', false],
    ['2026-07-15T08:59:00-04:00', false],
    ['2026-07-15T09:00:00-04:00', true],
    ['2026-07-15T20:59:59-04:00', true],
    ['2026-07-15T21:00:00-04:00', false],
    ['2026-07-15T00:00:00-04:00', false],
  ])('%s → %s', (instante, esperado) => {
    expect(enVentanaDeEnvio(new Date(instante))).toBe(esperado);
  });

  it('la misma hora UTC cambia de resultado entre verano e invierno', () => {
    expect(enVentanaDeEnvio(new Date('2026-01-15T12:00:00Z'))).toBe(true);
    expect(enVentanaDeEnvio(new Date('2026-07-15T12:00:00Z'))).toBe(false);
  });
});
