import { normalizarTelefono } from '@corexa/shared';
import { propiedad } from '../mensajeria/canal.js';
import { esPedidoDeBaja } from './baja.js';
import type { EstadoMensajeWhatsapp } from './proveedor.js';

/**
 * Lo que COREXA entiende de un aviso de Meta (webhooks `messages`,
 * `message_template_status_update`, `template_category_update` y `account_update`). Todo lo demás
 * se descarta aquí: de un mensaje entrante que no pide la baja no sale nada.
 */

export interface AvisoEntrega {
  clase: 'entrega';
  phoneNumberId: string;
  entregado: boolean;
  /** `biz_opaque_callback_data`; `null` si Meta no la trae. */
  referencia: string | null;
  mensajeId: string | null;
  /** Código de Meta de la falla. */
  codigo: number | null;
  /** Segundos desde 1970. */
  momento: number | null;
}

export interface CambioDeMensaje {
  estado?: EstadoMensajeWhatsapp;
  categoria?: string;
  motivo?: string | null;
}

export type AvisoMeta =
  | AvisoEntrega
  /** `momento`: segundos desde 1970, del mensaje. */
  | { clase: 'baja'; phoneNumberId: string; telefono: string; momento: number | null }
  | { clase: 'mensaje'; wabaId: string; nombre: string; cambio: CambioDeMensaje }
  | { clase: 'restringida'; wabaId: string }
  /** `momento`: segundos desde 1970, del aviso. */
  | { clase: 'corte'; wabaId: string; momento: number | null };

/** Los identificadores y textos cortos de Meta. Otra cosa no se le pasa a la base. */
const ID_META = /^\d{1,30}$/;
const ID_MENSAJE = /^[\w+/=.:-]{1,200}$/;
const NOMBRE = /^[a-z0-9_]{1,80}$/;
const CODIGO_MOTIVO = /^[A-Z_]{1,80}$/;
const CATEGORIA = /^[A-Z_]{1,20}$/;
const TELEFONO = /^\d{8,15}$/;

function que(valor: unknown, forma: RegExp): string | null {
  return typeof valor === 'string' && forma.test(valor) ? valor : null;
}

function lista(valor: unknown): unknown[] {
  return Array.isArray(valor) ? (valor as unknown[]) : [];
}

function entero(valor: unknown): number | null {
  const numero = typeof valor === 'string' ? Number(valor) : valor;
  return Number.isSafeInteger(numero) ? (numero as number) : null;
}

/** `sent` no se anota; `read` cuenta como entregado y no se guarda que se leyó. */
const ENTREGADO: ReadonlyMap<unknown, boolean> = new Map([
  ['delivered', true],
  ['read', true],
  ['failed', false],
]);

function entrega(estado: unknown, phoneNumberId: string): AvisoMeta[] {
  const entregado = ENTREGADO.get(propiedad(estado, 'status'));
  if (entregado === undefined) return [];
  const opaco = propiedad(estado, 'biz_opaque_callback_data');
  const referencia = typeof opaco === 'string' && opaco !== '' ? opaco : null;
  const mensajeId = que(propiedad(estado, 'id'), ID_MENSAJE);
  if (referencia === null && mensajeId === null) return [];
  const [error] = lista(propiedad(estado, 'errors'));
  return [
    {
      clase: 'entrega',
      phoneNumberId,
      entregado,
      referencia,
      mensajeId,
      codigo: entero(propiedad(error, 'code')),
      momento: entero(propiedad(estado, 'timestamp')),
    },
  ];
}

/** Sin `from` (usuarios con nombre de usuario y sin número a la vista) no hay a quién dar de baja. */
function baja(mensaje: unknown, phoneNumberId: string): AvisoMeta[] {
  if (propiedad(mensaje, 'type') !== 'text') return [];
  if (!esPedidoDeBaja(propiedad(propiedad(mensaje, 'text'), 'body'))) return [];
  const desde = que(propiedad(mensaje, 'from'), TELEFONO);
  const telefono = desde === null ? null : normalizarTelefono(`+${desde}`);
  if (telefono === null) return [];
  const momento = entero(propiedad(mensaje, 'timestamp'));
  return [{ clase: 'baja', phoneNumberId, telefono, momento }];
}

function deMensajes(valor: unknown): AvisoMeta[] {
  const phoneNumberId = que(propiedad(propiedad(valor, 'metadata'), 'phone_number_id'), ID_META);
  if (phoneNumberId === null) return [];
  return [
    ...lista(propiedad(valor, 'statuses')).flatMap((e) => entrega(e, phoneNumberId)),
    ...lista(propiedad(valor, 'messages')).flatMap((m) => baja(m, phoneNumberId)),
  ];
}

/** `FLAGGED` y `LOCKED` no cambian si se puede enviar. */
const ESTADOS: ReadonlyMap<unknown, EstadoMensajeWhatsapp> = new Map([
  ['APPROVED', 'aprobado'],
  ['REINSTATED', 'aprobado'],
  ['REJECTED', 'rechazado'],
  ['PENDING', 'pendiente'],
  ['IN_APPEAL', 'pendiente'],
  ['UNARCHIVED', 'pendiente'],
  ['PAUSED', 'pausado'],
  ['LIMIT_EXCEEDED', 'pausado'],
  ['DISABLED', 'deshabilitado'],
  ['ARCHIVED', 'deshabilitado'],
  ['DELETED', 'deshabilitado'],
  ['PENDING_DELETION', 'deshabilitado'],
]);

function cambioDeEstado(valor: unknown): CambioDeMensaje | null {
  const estado = ESTADOS.get(propiedad(valor, 'event'));
  if (estado === undefined) return null;
  const categoria = que(propiedad(valor, 'message_template_category'), CATEGORIA);
  const motivo = que(propiedad(valor, 'reason'), CODIGO_MOTIVO);
  return {
    estado,
    motivo: motivo === 'NONE' ? null : motivo,
    ...(categoria === null ? {} : { categoria }),
  };
}

/** El anuncio de un cambio futuro trae `correct_category` y todavía no cambia nada. */
function cambioDeCategoria(valor: unknown): CambioDeMensaje | null {
  if (propiedad(valor, 'correct_category') !== undefined) return null;
  const categoria = que(propiedad(valor, 'new_category'), CATEGORIA);
  return categoria === null ? null : { categoria };
}

function deMensajeEnCuenta(
  valor: unknown,
  wabaId: string | null,
  cambio: CambioDeMensaje | null,
): AvisoMeta[] {
  const nombre = que(propiedad(valor, 'message_template_name'), NOMBRE);
  const enEspanol = propiedad(valor, 'message_template_language') === 'es';
  if (wabaId === null || nombre === null || cambio === null || !enEspanol) return [];
  return [{ clase: 'mensaje', wabaId, nombre, cambio }];
}

/** Las restricciones que impiden avisar. Las de llamadas o de agregar números no. */
const RESTRICCIONES: ReadonlySet<unknown> = new Set([
  'RESTRICTED_BIZ_INITIATED_MESSAGING',
  'RESTRICTED_DIRECT_SEND_UTILITY_TEMPLATES',
  'RESTRICTED_UTILITY_TEMPLATES',
]);

function restringe(valor: unknown): boolean {
  const evento = propiedad(valor, 'event');
  if (evento === 'DISABLED_UPDATE') {
    return propiedad(propiedad(valor, 'ban_info'), 'waba_ban_state') === 'DISABLE';
  }
  if (evento !== 'ACCOUNT_RESTRICTION') return false;
  const detalle = lista(propiedad(valor, 'restriction_info'));
  // Sin detalle no se sabe cuál es: se trata como restringida y los avisos salen por correo.
  return (
    detalle.length === 0 || detalle.some((r) => RESTRICCIONES.has(propiedad(r, 'restriction_type')))
  );
}

/** El gimnasio cortó la conexión desde su celular o la cuenta ya no existe. */
const CORTES: ReadonlySet<unknown> = new Set(['PARTNER_REMOVED', 'ACCOUNT_DELETED']);

function deCuenta(valor: unknown, entrada: string | null, momento: number | null): AvisoMeta[] {
  // En `PARTNER_REMOVED`, `entry.id` es la empresa asociada: la cuenta viene en `waba_info`.
  const wabaId = que(propiedad(propiedad(valor, 'waba_info'), 'waba_id'), ID_META) ?? entrada;
  if (wabaId === null) return [];
  if (CORTES.has(propiedad(valor, 'event'))) return [{ clase: 'corte', wabaId, momento }];
  return restringe(valor) ? [{ clase: 'restringida', wabaId }] : [];
}

function deCambio(cambio: unknown, wabaId: string | null, momento: number | null): AvisoMeta[] {
  const valor = propiedad(cambio, 'value');
  switch (propiedad(cambio, 'field')) {
    case 'messages':
      return deMensajes(valor);
    case 'message_template_status_update':
      return deMensajeEnCuenta(valor, wabaId, cambioDeEstado(valor));
    case 'template_category_update':
      return deMensajeEnCuenta(valor, wabaId, cambioDeCategoria(valor));
    case 'account_update':
      return deCuenta(valor, wabaId, momento);
    default:
      return [];
  }
}

export function leerAvisos(cuerpo: unknown): AvisoMeta[] {
  return lista(propiedad(cuerpo, 'entry')).flatMap((entrada) => {
    const wabaId = que(propiedad(entrada, 'id'), ID_META);
    const momento = entero(propiedad(entrada, 'time'));
    return lista(propiedad(entrada, 'changes')).flatMap((c) => deCambio(c, wabaId, momento));
  });
}
