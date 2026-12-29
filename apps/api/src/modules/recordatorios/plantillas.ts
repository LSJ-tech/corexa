import type { NombrePlantilla, TipoAvisoCorreo } from '@corexa/shared';

/** La plantilla del correo de cada tipo de aviso. Los refuerzos van solo por WhatsApp. */
export const PLANTILLA_DE: Record<TipoAvisoCorreo, NombrePlantilla> = {
  preventivo: 'aviso_vencimiento',
  vencido: 'plan_vencido',
  moroso: 'recordatorio_moroso',
  pago_recibido: 'pago_recibido',
};
