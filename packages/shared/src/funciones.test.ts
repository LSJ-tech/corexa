import { describe, expect, it } from 'vitest';
import { ETIQUETA_FUNCION, esFuncionPlan, FUNCIONES_PLAN } from './funciones.js';

describe('funciones de un plan comercial', () => {
  it('reconoce las funciones del plan y rechaza cualquier otra cosa', () => {
    expect(esFuncionPlan('cobro_en_linea')).toBe(true);
    expect(esFuncionPlan('cobro_automatico')).toBe(true);
    expect(esFuncionPlan('whatsapp_automatico')).toBe(true);
    expect(esFuncionPlan('otra')).toBe(false);
    expect(esFuncionPlan(null)).toBe(false);
    expect(esFuncionPlan(42)).toBe(false);
  });

  it('cada función tiene su etiqueta para la interfaz', () => {
    expect(FUNCIONES_PLAN.map((f) => ETIQUETA_FUNCION[f])).toEqual([
      'Cobro en línea',
      'Cobro automático',
      'WhatsApp automático',
    ]);
  });
});
