import { z } from 'zod';
import type { Permiso } from '../permisos.js';
import { esquemaAutorizacionIngreso } from './asistencia.js';
import { esquemaAnularPago } from './pagos.js';

/**
 * Solicitudes de aprobación (diseño 2026-12-05): el entrenador pide una acción delicada y un
 * administrador o staff la aprueba. Al aprobar, el servidor ejecuta la acción real con las
 * mismas reglas que la ruta directa.
 */

export const TIPOS_SOLICITUD = ['anular_pago', 'autorizar_ingreso'] as const;
export type TipoSolicitud = (typeof TIPOS_SOLICITUD)[number];

export const ESTADOS_SOLICITUD = [
  'pendiente',
  'aprobada',
  'rechazada',
  'vencida',
  'no_aplicable',
] as const;
export type EstadoSolicitud = (typeof ESTADOS_SOLICITUD)[number];

/** Cuánto dura una solicitud sin resolverse. Un socio espera en la puerta: el ingreso vence pronto. */
export const VENCIMIENTO_SOLICITUD_MINUTOS: Record<TipoSolicitud, number> = {
  anular_pago: 24 * 60,
  autorizar_ingreso: 10,
};

/** Quien resuelve necesita, además de `solicitudes.resolver`, el permiso de la acción pedida. */
export const PERMISO_DE_SOLICITUD: Record<TipoSolicitud, Permiso> = {
  anular_pago: 'pagos.anular',
  autorizar_ingreso: 'asistencia.autorizar',
};

const id = z.uuid({ error: 'Identificador inválido.' });

export const esquemaCrearSolicitud = z.discriminatedUnion('tipo', [
  z.strictObject({
    tipo: z.literal('anular_pago'),
    pagoId: id,
    motivo: esquemaAnularPago.shape.motivo,
  }),
  z.strictObject({
    tipo: z.literal('autorizar_ingreso'),
    socioId: id,
    motivo: esquemaAutorizacionIngreso.shape.motivo,
  }),
]);

export const esquemaResolverSolicitud = z.discriminatedUnion('decision', [
  z.strictObject({ decision: z.literal('aprobar') }),
  z.strictObject({
    decision: z.literal('rechazar'),
    motivo: z
      .string()
      .trim()
      .min(3, { error: 'Cuéntale al entrenador por qué.' })
      .max(300, { error: 'El motivo es demasiado largo.' }),
  }),
]);

const persona = z.object({ id: z.string(), nombre: z.string() });

export const esquemaSolicitud = z.object({
  id: z.string(),
  tipo: z.enum(TIPOS_SOLICITUD),
  estado: z.enum(ESTADOS_SOLICITUD),
  motivo: z.string(),
  creadaEn: z.string(),
  venceEn: z.string(),
  solicitante: persona,
  resolvio: persona.nullable(),
  resueltaEn: z.string().nullable(),
  motivoRechazo: z.string().nullable(),
  /** Por qué ya no se pudo aplicar (solo en "no aplicable"). */
  resultado: z.string().nullable(),
  socio: z.object({ id: z.string(), nombre: z.string(), apellido: z.string() }).nullable(),
  /** Solo al anular un pago: lo que el administrador está por anular, con datos de hoy. */
  pago: z
    .object({ monto: z.number(), fechaPago: z.string(), vencimientoAnterior: z.string() })
    .nullable(),
});

export const esquemaListaSolicitudes = z.object({ solicitudes: z.array(esquemaSolicitud) });
export const esquemaTotalSolicitudes = z.object({ total: z.number() });
export const esquemaFiltroSolicitudes = z.strictObject({
  estado: z.enum(['pendientes', 'resueltas']).default('pendientes'),
});

export type CrearSolicitud = z.infer<typeof esquemaCrearSolicitud>;
export type ResolverSolicitud = z.infer<typeof esquemaResolverSolicitud>;
export type Solicitud = z.infer<typeof esquemaSolicitud>;
