import { z } from 'zod';
import { tienePermiso, type Permiso, type Rol } from '../permisos.js';
import { esquemaAutorizacionIngreso } from './asistencia.js';
import { esquemaFecha } from './campos.js';
import {
  esquemaAjusteDeVencimiento,
  esquemaAjustePedido,
  esquemaCongelar,
  esquemaPlanEntrada,
  esquemaPrecioEspecial,
} from './gestion.js';
import { esquemaAnularPago } from './pagos.js';

/**
 * Solicitudes de aprobación (diseño 2026-12-05): quien no puede hacer una acción delicada la pide
 * y alguien que sí puede la aprueba. Al aprobar, el servidor ejecuta la acción real con las
 * mismas reglas que la ruta directa.
 */

export const TIPOS_SOLICITUD = [
  'anular_pago',
  'autorizar_ingreso',
  'crear_plan',
  'editar_plan',
  'precio_especial',
  'congelar',
  'reactivar',
  'congelar_con_deuda',
  'cambiar_vencimiento',
] as const;
export type TipoSolicitud = (typeof TIPOS_SOLICITUD)[number];

/** Los tipos de la etapa 3: llevan lo pedido en `datos` y se ensayan al pedirlos. */
export const TIPOS_SOLICITUD_ETAPA_3 = [
  'crear_plan',
  'editar_plan',
  'precio_especial',
  'congelar',
  'reactivar',
  'congelar_con_deuda',
  'cambiar_vencimiento',
] as const satisfies readonly TipoSolicitud[];

/** Los que mueven o esconden lo que se debe (diseño 2026-12-30): los resuelve el administrador. */
export const TIPOS_DE_VENCIMIENTO = [
  'congelar_con_deuda',
  'cambiar_vencimiento',
] as const satisfies readonly TipoSolicitud[];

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
  crear_plan: 24 * 60,
  editar_plan: 24 * 60,
  precio_especial: 24 * 60,
  congelar: 24 * 60,
  reactivar: 24 * 60,
  congelar_con_deuda: 24 * 60,
  cambiar_vencimiento: 24 * 60,
};

/** Quien resuelve necesita, además de `solicitudes.resolver`, el permiso de la acción pedida. */
export const PERMISO_DE_SOLICITUD: Record<TipoSolicitud, Permiso> = {
  anular_pago: 'pagos.anular',
  autorizar_ingreso: 'asistencia.autorizar',
  crear_plan: 'planes.gestionar',
  editar_plan: 'planes.gestionar',
  precio_especial: 'planes.gestionar',
  congelar: 'planes.gestionar',
  reactivar: 'planes.gestionar',
  congelar_con_deuda: 'membresias.ajustar_vencimiento',
  cambiar_vencimiento: 'membresias.ajustar_vencimiento',
};

/** Se pide solo lo que el rol no puede hacer directo. */
export function puedePedir(rol: Rol, tipo: TipoSolicitud): boolean {
  return tienePermiso(rol, 'solicitudes.crear') && !tienePermiso(rol, PERMISO_DE_SOLICITUD[tipo]);
}

export function puedeResolver(rol: Rol, tipo: TipoSolicitud): boolean {
  return tienePermiso(rol, 'solicitudes.resolver') && tienePermiso(rol, PERMISO_DE_SOLICITUD[tipo]);
}

export function tiposQueResuelve(rol: Rol): TipoSolicitud[] {
  return TIPOS_SOLICITUD.filter((tipo) => puedeResolver(rol, tipo));
}

const id = z.uuid({ error: 'Identificador inválido.' });

/** Qué hacer con quien debe: no cobrarle meses o días que no vino, o dejarlo congelado. */
export const esquemaOpcionCongelarConDeuda = z.discriminatedUnion('tipo', [
  esquemaAjustePedido.options[0],
  esquemaAjustePedido.options[1],
  z.strictObject({ tipo: z.literal('congelar'), desde: esquemaFecha }),
]);
export type OpcionCongelarConDeuda = z.infer<typeof esquemaOpcionCongelarConDeuda>;

/** El motivo de lo que no tiene uno propio en la ruta directa: el mismo de autorizar un ingreso. */
const motivoSolicitud = esquemaAutorizacionIngreso.shape.motivo;

export const esquemaCrearSolicitud = z.discriminatedUnion('tipo', [
  z.strictObject({
    tipo: z.literal('anular_pago'),
    pagoId: id,
    motivo: esquemaAnularPago.shape.motivo,
  }),
  z.strictObject({
    tipo: z.literal('autorizar_ingreso'),
    socioId: id,
    motivo: motivoSolicitud,
  }),
  z.strictObject({
    tipo: z.literal('crear_plan'),
    plan: esquemaPlanEntrada,
    motivo: motivoSolicitud,
  }),
  z.strictObject({
    tipo: z.literal('editar_plan'),
    planId: id,
    plan: esquemaPlanEntrada,
    motivo: motivoSolicitud,
  }),
  // monto null: quitar el precio especial. El motivo es el mismo que queda guardado (1 a 120).
  z.strictObject({
    tipo: z.literal('precio_especial'),
    socioId: id,
    monto: esquemaPrecioEspecial.shape.monto.nullable(),
    motivo: esquemaPrecioEspecial.shape.motivo,
  }),
  z.strictObject({
    tipo: z.literal('congelar'),
    socioId: id,
    desde: esquemaCongelar.shape.desde,
    motivo: esquemaCongelar.shape.motivo,
  }),
  z.strictObject({ tipo: z.literal('reactivar'), socioId: id, motivo: motivoSolicitud }),
  z.strictObject({
    tipo: z.literal('congelar_con_deuda'),
    socioId: id,
    opcion: esquemaOpcionCongelarConDeuda,
    vencimientoEsperado: esquemaFecha,
    motivo: esquemaCongelar.shape.motivo,
  }),
  z.strictObject({
    tipo: z.literal('cambiar_vencimiento'),
    socioId: id,
    vencimiento: esquemaFecha,
    vencimientoEsperado: esquemaFecha,
    motivo: esquemaCongelar.shape.motivo,
  }),
]);

export const esquemaResolverSolicitud = z.discriminatedUnion('decision', [
  z.strictObject({ decision: z.literal('aprobar') }),
  z.strictObject({
    decision: z.literal('rechazar'),
    motivo: z
      .string()
      .trim()
      .min(3, { error: 'Explica por qué, para quien lo pidió.' })
      .max(300, { error: 'El motivo es demasiado largo.' }),
  }),
]);

const persona = z.object({ id: z.string(), nombre: z.string() });

const vistaPlan = z.object({
  nombre: z.string(),
  precio: z.number(),
  duracionDias: z.number(),
  duracionMeses: z.number().nullable(),
  visitasSemana: z.number().nullable(),
  activo: z.boolean(),
});
export type VistaPlan = z.infer<typeof vistaPlan>;

/**
 * Lo que el aprobador verá de una solicitud de la etapa 3. Con la solicitud pendiente trae los
 * datos de hoy (`actual`); resuelta, solo lo que se pidió.
 */
export const esquemaDetalleSolicitud = z.discriminatedUnion('clase', [
  // actual: el plan de hoy (solo editar y solo pendiente); propuesto: lo que quedaría guardado.
  z.object({ clase: z.literal('plan'), actual: vistaPlan.nullable(), propuesto: vistaPlan }),
  // nuevo null: quitar. actual: el precio especial de hoy (null = no tiene), solo pendiente.
  z.object({
    clase: z.literal('precio'),
    nuevo: z.number().nullable(),
    plan: z.object({ nombre: z.string(), precio: z.number() }).nullable(),
    actual: z.number().nullable(),
  }),
  z.object({ clase: z.literal('congelar'), desde: z.string(), vencimiento: z.string().nullable() }),
  z.object({
    clase: z.literal('reactivar'),
    congeladaDesde: z.string().nullable(),
    dias: z.number().nullable(),
    vencimientoAntes: z.string().nullable(),
    vencimientoDespues: z.string().nullable(),
  }),
  /**
   * Mover el vencimiento o congelar a quien debe. `desde` y `hasta` son lo que no se cobraría (o
   * desde cuándo se congela); resuelta, los datos de hoy van en null.
   */
  z.object({
    clase: z.literal('vencimiento'),
    opcion: z.enum(['congelar', 'meses', 'dias', 'fecha']),
    desde: z.string().nullable(),
    hasta: z.string().nullable(),
    vencimientoAntes: z.string().nullable(),
    vencimientoDespues: z.string().nullable(),
    dejaDeCobrar: z.number().nullable(),
    ingresos: z.number().nullable(),
  }),
]);
export type DetalleSolicitud = z.infer<typeof esquemaDetalleSolicitud>;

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
  /** Solo en los tipos de la etapa 3. Opcional: un panel nuevo frente a una API anterior no se rompe. */
  detalle: esquemaDetalleSolicitud.nullable().optional(),
});

/** Los vencimientos movidos de un socio y las solicitudes que esperan para mover el suyo. */
export const esquemaHistorialVencimientos = z.object({
  ajustes: z.array(esquemaAjusteDeVencimiento),
  pendientes: z.array(
    esquemaSolicitud.pick({
      id: true,
      tipo: true,
      detalle: true,
      solicitante: true,
      venceEn: true,
    }),
  ),
});
export type HistorialVencimientos = z.infer<typeof esquemaHistorialVencimientos>;

export const esquemaListaSolicitudes = z.object({ solicitudes: z.array(esquemaSolicitud) });
export const esquemaTotalSolicitudes = z.object({ total: z.number() });
export const esquemaFiltroSolicitudes = z.strictObject({
  estado: z.enum(['pendientes', 'resueltas']).default('pendientes'),
});

export type CrearSolicitud = z.infer<typeof esquemaCrearSolicitud>;
export type ResolverSolicitud = z.infer<typeof esquemaResolverSolicitud>;
export type Solicitud = z.infer<typeof esquemaSolicitud>;
