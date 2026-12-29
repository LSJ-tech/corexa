/**
 * Plantillas de mensajes (CLAUDE.md §13). El nombre es el de la plantilla de WhatsApp;
 * el correo usa el mismo texto. El WhatsApp manual tiene el suyo (`whatsapp.ts`).
 */
const PLANTILLAS = {
  aviso_vencimiento: {
    asunto: 'Tu plan está por vencer',
    texto:
      'Hola {{1}}, tu plan en {{2}} vence el {{3}}. Puedes renovarlo en recepción. ¡Te esperamos!',
  },
  plan_vencido: {
    asunto: 'Tu plan venció',
    texto:
      'Hola {{1}}, tu plan en {{2}} venció el {{3}}. Renuévalo para seguir entrenando sin problemas.',
  },
  recordatorio_moroso: {
    asunto: 'Tienes pendiente la renovación de tu plan',
    texto:
      'Hola {{1}}, en {{2}} tenemos pendiente la renovación de tu plan, vencido el {{3}}. Si ya pagaste, ignora este mensaje.',
  },
  pago_recibido: {
    asunto: 'Recibimos tu pago',
    texto:
      'Hola {{1}}, recibimos tu pago de {{2}}. Tu plan queda vigente hasta el {{3}}. ¡Gracias!',
  },
} as const;

export type NombrePlantilla = keyof typeof PLANTILLAS;

const VARIABLES_POR_PLANTILLA = 3;

/**
 * Texto final de una plantilla. Las variables llegan ya formateadas (fecha dd-mm-aaaa,
 * monto en pesos) y en el orden {{1}}, {{2}}, {{3}}.
 */
export function textoPlantilla(nombre: NombrePlantilla, variables: readonly string[]): string {
  if (variables.length !== VARIABLES_POR_PLANTILLA || variables.includes('')) {
    throw new RangeError(`La plantilla ${nombre} necesita ${VARIABLES_POR_PLANTILLA} variables.`);
  }
  // Un solo reemplazo con función: ni "$" ni "{{n}}" dentro de un valor se interpretan.
  return PLANTILLAS[nombre].texto.replace(
    /\{\{([123])\}\}/g,
    (_marcador, numero: string) => variables[Number(numero) - 1] ?? '',
  );
}

/** Asunto del correo de una plantilla. */
export function asuntoPlantilla(nombre: NombrePlantilla): string {
  return PLANTILLAS[nombre].asunto;
}
