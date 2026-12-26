/**
 * Funciones extra que un plan comercial puede incluir (plan Pro). El plan Básico no lleva
 * ninguna. Se revisan en el servidor: la interfaz solo las usa para mostrar u ocultar.
 * Sumar una función exige actualizar también el CHECK de `planes_comerciales.funciones`.
 */
export const FUNCIONES_PLAN = [
  'cobro_en_linea',
  'cobro_automatico',
  'whatsapp_automatico',
] as const;
export type FuncionPlan = (typeof FUNCIONES_PLAN)[number];

export const ETIQUETA_FUNCION: Record<FuncionPlan, string> = {
  cobro_en_linea: 'Cobro en línea',
  cobro_automatico: 'Cobro automático',
  whatsapp_automatico: 'WhatsApp automático',
};

export function esFuncionPlan(valor: unknown): valor is FuncionPlan {
  return typeof valor === 'string' && (FUNCIONES_PLAN as readonly string[]).includes(valor);
}
