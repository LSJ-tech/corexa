/**
 * Mensajes de WhatsApp automático (diseño 2026-12-25, §5): COREXA los crea en la cuenta de cada
 * gimnasio y Meta los revisa. Todos los textos están aquí. Un texto nuevo es un mensaje nuevo,
 * con otra versión en el nombre.
 */
import type { NombrePlantilla } from './plantillas.js';

export const IDIOMA_WHATSAPP = 'es';
export const CATEGORIA_WHATSAPP = 'UTILITY';

const PIE = 'Responde BAJA para no recibir más avisos.';
/** El gimnasio usa un número aparte, solo para avisos: nadie lee lo que se responda. */
const SIN_CONSULTAS = 'Este número no recibe consultas.';

/** La ruta se completa con la dirección del panel; `ejemplo` es lo que Meta usa para revisarla. */
const BOTON_PAGAR = {
  texto: 'Pagar',
  ruta: '/pagar/{{1}}',
  ejemplo: 'codigo-de-ejemplo',
} as const;

const EJEMPLO_DE_PLAN = ['Camila', 'Gimnasio Ejemplo', '05-12-2026'] as const;

const TEXTOS = [
  {
    tipo: 'aviso_vencimiento',
    base: 'corexa_por_vencer',
    cuerpo: 'Hola {{1}}, tu plan en {{2}} vence el {{3}}. Si ya lo renovaste, ignora este mensaje.',
    ejemplo: EJEMPLO_DE_PLAN,
    conBoton: true,
  },
  {
    tipo: 'plan_vencido',
    base: 'corexa_vencido',
    cuerpo: 'Hola {{1}}, tu plan en {{2}} venció el {{3}}. Si ya pagaste, ignora este mensaje.',
    ejemplo: EJEMPLO_DE_PLAN,
    conBoton: true,
  },
  {
    tipo: 'recordatorio_moroso',
    base: 'corexa_moroso',
    cuerpo:
      'Hola {{1}}, tienes pendiente la renovación de tu plan en {{2}}, vencido el {{3}}. Si ya pagaste, ignora este mensaje.',
    ejemplo: EJEMPLO_DE_PLAN,
    conBoton: true,
  },
  {
    tipo: 'pago_recibido',
    base: 'corexa_pago_recibido',
    cuerpo:
      'Hola {{1}}, recibimos tu pago de {{2}}. Tu plan queda vigente hasta el {{3}}. ¡Gracias!',
    ejemplo: ['Camila', '$25.000', '05-01-2027'],
    conBoton: false,
  },
] as const satisfies readonly {
  tipo: NombrePlantilla;
  base: string;
  cuerpo: string;
  ejemplo: readonly string[];
  conBoton: boolean;
}[];

export interface MensajeWhatsapp {
  /** Nombre del mensaje en Meta, con su versión. */
  nombre: string;
  tipo: NombrePlantilla;
  /** Lleva el botón para pagar. */
  conPago: boolean;
  cuerpo: string;
  /** Un valor ficticio por variable del cuerpo. */
  ejemplo: readonly string[];
  pie: string;
  boton: typeof BOTON_PAGAR | null;
}

export const MENSAJES_WHATSAPP: readonly MensajeWhatsapp[] = TEXTOS.flatMap(
  ({ tipo, base, cuerpo, ejemplo, conBoton }) => {
    const simple = { tipo, cuerpo: `${cuerpo} ${SIN_CONSULTAS}`, ejemplo, pie: PIE };
    const mensajes: MensajeWhatsapp[] = [
      { ...simple, nombre: `${base}_v1`, conPago: false, boton: null },
    ];
    if (conBoton) {
      mensajes.push({ ...simple, nombre: `${base}_pago_v1`, conPago: true, boton: BOTON_PAGAR });
    }
    return mensajes;
  },
);

export function mensajeWhatsapp(nombre: string): MensajeWhatsapp | undefined {
  return MENSAJES_WHATSAPP.find((mensaje) => mensaje.nombre === nombre);
}

/**
 * Nombre del mensaje a enviar: la versión con botón si hay pago y está aprobada; si no, la
 * simple; si ninguna sirve, `null`.
 */
export function mensajePara(
  tipo: NombrePlantilla,
  { conPago, aprobados }: { conPago: boolean; aprobados: ReadonlySet<string> },
): string | null {
  const sirven = MENSAJES_WHATSAPP.filter(
    (mensaje) => mensaje.tipo === tipo && aprobados.has(mensaje.nombre),
  );
  const elegido =
    (conPago ? sirven.find((mensaje) => mensaje.conPago) : undefined) ??
    sirven.find((mensaje) => !mensaje.conPago);
  return elegido?.nombre ?? null;
}
