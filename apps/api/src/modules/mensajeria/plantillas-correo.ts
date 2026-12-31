import { textoPlantilla, type NombrePlantilla } from '@corexa/shared';
import type { BajaCorreo } from './canal.js';
import { boton, comprobante, fechaGrande, paginaCorreo, parrafo } from './diseno.js';

/**
 * Cómo se ven por correo las plantillas de cobranza. El párrafo es el texto de la plantilla,
 * el mismo de WhatsApp; el diseño solo lo destaca. Nunca se le escribe "moroso" al socio.
 */
const AVISOS = {
  aviso_vencimiento: {
    titular: 'Tu plan está por vencer',
    bajada: 'Renueva a tiempo y sigue entrenando.',
    rotulo: 'Tu plan vence este día',
    tono: 'amarillo',
  },
  plan_vencido: {
    titular: 'Tu plan venció',
    bajada: 'Renuévalo para seguir entrenando.',
    rotulo: 'Tu plan venció este día',
    tono: 'naranjo',
  },
  recordatorio_moroso: {
    titular: 'Tu renovación está pendiente',
    bajada: 'Pasa por recepción para ponerte al día.',
    bajadaConEnlace: 'Puedes ponerte al día en línea o en recepción.',
    rotulo: 'Tu plan venció este día',
    tono: 'naranjo',
  },
} as const;

/**
 * HTML de una plantilla. Las variables llegan como para el texto (CLAUDE.md §13): en los
 * avisos, nombre, gimnasio y fecha; en el pago recibido, nombre, monto y vencimiento. Con
 * `urlPago` los avisos llevan el botón para pagar en línea; el pago recibido, nunca.
 */
export function htmlDePlantilla(
  nombre: NombrePlantilla,
  variables: readonly string[],
  gimnasio?: string,
  urlPago?: string,
  baja?: BajaCorreo,
): string {
  const texto = parrafo(textoPlantilla(nombre, variables));
  const [persona = '', segunda = '', tercera = ''] = variables;

  if (nombre === 'pago_recibido') {
    const filas: [string, string][] = [['Vigente hasta', tercera]];
    if (gimnasio !== undefined) filas.unshift(['Gimnasio', gimnasio]);
    return paginaCorreo(
      {
        gimnasio: gimnasio ?? null,
        titular: 'Recibimos tu pago',
        bajada: `Gracias, ${persona}. Tu plan sigue activo.`,
      },
      [comprobante(segunda, filas), texto],
      baja,
    );
  }

  const aviso = AVISOS[nombre];
  const pagar =
    urlPago === undefined
      ? []
      : [`<div style="margin:0 0 20px">${boton('Pagar en línea', urlPago)}</div>`];
  const bajada =
    urlPago !== undefined && 'bajadaConEnlace' in aviso ? aviso.bajadaConEnlace : aviso.bajada;
  const cuerpo = [
    fechaGrande({ fecha: tercera, rotulo: aviso.rotulo, tono: aviso.tono }),
    ...pagar,
    texto,
  ];
  return paginaCorreo({ gimnasio: segunda, titular: aviso.titular, bajada }, cuerpo, baja);
}
