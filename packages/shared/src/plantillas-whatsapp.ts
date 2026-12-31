/**
 * Mensajes de WhatsApp automático (diseño 2026-12-25, §5): COREXA los crea en la cuenta de cada
 * gimnasio y Meta los revisa. Todos los textos están aquí. Un texto nuevo es un mensaje nuevo,
 * con otra versión en el nombre.
 */
import type { TipoRefuerzo } from './recordatorios.js';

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

const EJEMPLO = ['Camila', 'Gimnasio Ejemplo'] as const;

const TEXTOS = [
  {
    tipo: 'refuerzo_vence_hoy',
    base: 'corexa_vence_hoy',
    cuerpo: 'Hola {{1}}, tu plan en {{2}} vence hoy. Si ya lo renovaste, ignora este mensaje.',
  },
  {
    tipo: 'refuerzo_pendiente',
    base: 'corexa_pendiente',
    cuerpo:
      'Hola {{1}}, la renovación de tu plan en {{2}} sigue pendiente. Si ya pagaste, ignora este mensaje.',
  },
] as const satisfies readonly { tipo: TipoRefuerzo; base: string; cuerpo: string }[];

export interface MensajeWhatsapp {
  /** Nombre del mensaje en Meta, con su versión. */
  nombre: string;
  tipo: TipoRefuerzo;
  /** Lleva el botón para pagar. */
  conPago: boolean;
  cuerpo: string;
  /** Un valor ficticio por variable del cuerpo. */
  ejemplo: readonly string[];
  pie: string;
  boton: typeof BOTON_PAGAR | null;
}

export const MENSAJES_WHATSAPP: readonly MensajeWhatsapp[] = TEXTOS.flatMap(
  ({ tipo, base, cuerpo }) => {
    const simple = { tipo, cuerpo: `${cuerpo} ${SIN_CONSULTAS}`, ejemplo: EJEMPLO, pie: PIE };
    return [
      { ...simple, nombre: `${base}_v1`, conPago: false, boton: null },
      { ...simple, nombre: `${base}_pago_v1`, conPago: true, boton: BOTON_PAGAR },
    ];
  },
);

/** Sin estos aprobados no se puede encender; los del botón se usan si están. */
export const MENSAJES_NECESARIOS: readonly string[] = MENSAJES_WHATSAPP.filter(
  (mensaje) => !mensaje.conPago,
).map((mensaje) => mensaje.nombre);

export function mensajeWhatsapp(nombre: string): MensajeWhatsapp | undefined {
  return MENSAJES_WHATSAPP.find((mensaje) => mensaje.nombre === nombre);
}

/**
 * Nombre del mensaje a enviar: la versión con botón si hay pago y está aprobada; si no, la
 * simple; si ninguna sirve, `null`.
 */
export function mensajePara(
  tipo: TipoRefuerzo,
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
