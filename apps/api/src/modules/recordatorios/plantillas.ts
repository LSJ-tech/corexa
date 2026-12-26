import type { NombrePlantilla, TipoAviso } from '@corexa/shared';

/** La plantilla (correo y WhatsApp) de cada tipo de aviso. */
export const PLANTILLA_DE: Record<TipoAviso, NombrePlantilla> = {
  preventivo: 'aviso_vencimiento',
  vencido: 'plan_vencido',
  moroso: 'recordatorio_moroso',
  pago_recibido: 'pago_recibido',
};
