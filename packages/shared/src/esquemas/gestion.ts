import { z } from 'zod';
import { ROLES, ROLES_DE_GIMNASIO } from '../permisos.js';
import { CANALES_AVISO, ESTADOS_RECORDATORIO, TIPOS_AVISO } from '../recordatorios.js';
import { hoyEnChile } from '../fechas.js';
import { RELACIONES, VIAS_AUTORIZACION } from '../menores.js';
import { tituloDePersona, tituloDePlan } from '../nombres.js';
import { COINCIDENCIAS } from '../parecidos.js';
import { SEXOS } from '../sexo.js';
import { esCelular } from '../telefono.js';
import {
  esquemaEmail,
  esquemaEmailDeCuenta,
  esquemaFecha,
  esquemaPesos,
  esquemaRut,
  esquemaTelefono,
} from './campos.js';
import { esquemaCobroAutomaticoSocio, esquemaResultadoInvitacion } from './cobro-automatico.js';
import { esquemaRegistrarPago } from './pagos.js';

/**
 * Esquemas de gestión del Sprint 1B (gimnasios, usuarios, planes, socios y dashboard).
 * Los de entrada son estrictos: un campo que no corresponde (por ejemplo, gimnasioId)
 * se rechaza. El gimnasio siempre sale de la sesión.
 */

const texto = (minimo: number, maximo: number, campo: string) =>
  z
    .string()
    .trim()
    .min(minimo, { error: `${campo} es obligatorio.` })
    .max(maximo, { error: `${campo} es demasiado largo.` });

const id = z.uuid({ error: 'Identificador inválido.' });

export const ESTADOS_COBRANZA = ['al_dia', 'por_vencer', 'vencido', 'moroso', 'congelado'] as const;
export const ESTADOS_MEMBRESIA = ['activa', 'congelada', 'terminada'] as const;

export const esquemaParamId = z.strictObject({ id });
export const esquemaParamUsuarioDeGimnasio = z.strictObject({ id, usuarioId: id });
export const esquemaCambioEstado = z.strictObject({ activo: z.boolean() });

// --- Gimnasios (superadmin) -------------------------------------------------

export const esquemaCrearGimnasio = z.strictObject({
  nombre: texto(2, 120, 'El nombre'),
  telefono: esquemaTelefono,
  rut: esquemaRut.nullable().default(null),
  admin: z.strictObject({ nombre: texto(2, 120, 'El nombre'), email: esquemaEmailDeCuenta }),
});

export const esquemaGimnasio = z.object({
  id: z.string(),
  nombre: z.string(),
  telefono: z.string(),
  rut: z.string().nullable(),
  activo: z.boolean(),
  diasAviso: z.number(),
  diasGracia: z.number(),
  creadoEn: z.string(),
  /** Con valor por defecto: el panel puede publicarse antes que la API sin romper Gimnasios. */
  listaRescate: z.boolean().default(false),
  actualizarDatos: z.boolean().default(false),
  carnetSocio: z.boolean().default(false),
});

/** Corrección de datos por el superadmin: se envía el formulario completo. */
export const esquemaEditarGimnasio = z.strictObject({
  nombre: texto(2, 120, 'El nombre'),
  telefono: esquemaTelefono,
  rut: esquemaRut.nullable(),
  /** El administrador del gimnasio. Sin él, no cambia. */
  admin: z
    .strictObject({ nombre: texto(2, 120, 'El nombre'), email: esquemaEmailDeCuenta })
    .optional(),
  /** Interruptor de la lista de rescate. Sin él, no cambia. */
  listaRescate: z.boolean().optional(),
  /** Interruptor de "Actualiza tus datos". Sin él, no cambia. */
  actualizarDatos: z.boolean().optional(),
  /** Interruptor de "Mi carnet". Sin él, no cambia. */
  carnetSocio: z.boolean().optional(),
});

// --- Usuarios del gimnasio --------------------------------------------------

export const esquemaCrearUsuario = z.strictObject({
  nombre: texto(2, 120, 'El nombre'),
  email: esquemaEmailDeCuenta,
  /** Sin rol se crea como staff, como antes de que existieran los tres roles. */
  rol: z.enum(ROLES_DE_GIMNASIO).default('staff'),
});

/** Solo el superadmin cambia el rol de un usuario que ya existe. */
export const esquemaCambiarRol = z.strictObject({ rol: z.enum(ROLES_DE_GIMNASIO) });

export const esquemaEditarUsuario = z
  .strictObject({
    nombre: texto(2, 120, 'El nombre').optional(),
    email: esquemaEmailDeCuenta.optional(),
    activo: z.boolean().optional(),
  })
  .refine(
    (datos) =>
      datos.nombre !== undefined || datos.email !== undefined || datos.activo !== undefined,
    {
      error: 'No hay cambios para guardar.',
    },
  );

export const esquemaUsuario = z.object({
  id: z.string(),
  nombre: z.string(),
  email: z.string(),
  rol: z.enum(ROLES),
  activo: z.boolean(),
  debeCambiarPassword: z.boolean(),
  ultimoLogin: z.string().nullable(),
  creadoEn: z.string(),
  /** El acceso de "Soporte COREXA": el administrador lo ve, pero no lo edita. */
  esSoporte: z.boolean(),
  /**
   * A la cuenta solo le queda el nombre: el correo viene vacío. Con valor por defecto: el panel
   * puede publicarse antes que la API.
   */
  datosEliminados: z.boolean().default(false),
});

/** El superadmin confirma escribiendo el nombre de la cuenta. */
export const esquemaEliminarDatosUsuario = z.strictObject({
  nombre: z.string().trim().min(1, { error: 'Escribe el nombre.' }).max(200),
});
export const esquemaResultadoEliminarDatosUsuario = z.object({
  resultado: z.enum(['borrada', 'solo_nombre']),
});
export type ResultadoEliminarDatosUsuario = z.infer<typeof esquemaResultadoEliminarDatosUsuario>;

/** Qué pasó con el correo de bienvenida al usuario nuevo. */
export const ENVIOS_BIENVENIDA = ['enviado', 'simulado', 'no_permitido', 'fallido'] as const;
export type EnvioBienvenida = (typeof ENVIOS_BIENVENIDA)[number];

/**
 * El usuario recibe un correo con un botón para crear su contraseña. La temporal se
 * devuelve como respaldo, para entregarla solo si el correo no salió.
 */
export const esquemaUsuarioCreado = z.object({
  usuario: esquemaUsuario,
  passwordTemporal: z.string(),
  correo: z.enum(ENVIOS_BIENVENIDA),
});

/** Resultado de volver a enviar el acceso a un usuario que aún no crea su contraseña. */
export const esquemaAccesoReenviado = z.object({ correo: z.enum(ENVIOS_BIENVENIDA) });

export const esquemaGimnasioCreado = z.object({
  gimnasio: esquemaGimnasio,
  admin: esquemaUsuario,
  passwordTemporal: z.string(),
  correo: z.enum(ENVIOS_BIENVENIDA),
});

export const esquemaDetalleGimnasio = z.object({
  gimnasio: esquemaGimnasio,
  admin: esquemaUsuario.nullable(),
});

/** La contraseña y el correo solo vienen si cambió el correo del administrador. */
export const esquemaGimnasioEditado = z.object({
  gimnasio: esquemaGimnasio,
  admin: esquemaUsuario.nullable(),
  passwordTemporal: z.string().nullable(),
  correo: z.enum(ENVIOS_BIENVENIDA).nullable(),
});

// --- Planes -----------------------------------------------------------------

export const esquemaPlanEntrada = z.strictObject({
  nombre: texto(1, 80, 'El nombre').transform(tituloDePlan),
  precio: esquemaPesos.refine((precio) => precio > 0, {
    error: 'El precio debe ser mayor que cero.',
  }),
  duracionDias: z
    .number({ error: 'Ingresa la duración en días.' })
    .int({ error: 'La duración debe ser un número entero de días.' })
    .min(1, { error: 'La duración debe ser de al menos 1 día.' })
    .max(3660, { error: 'La duración es demasiado larga.' }),
  /**
   * Con valor, el plan dura meses y vence el mismo día. null: dura `duracionDias`. Si no
   * viene (un panel anterior), no se cambia.
   */
  duracionMeses: z
    .number({ error: 'Ingresa la duración en meses.' })
    .int({ error: 'La duración debe ser un número entero de meses.' })
    .min(1, { error: 'La duración debe ser de al menos 1 mes.' })
    .max(120, { error: 'La duración es demasiado larga.' })
    .nullable()
    .optional(),
  /** Máximo de días por semana que cubre el plan; null: sin límite. */
  visitasSemana: z
    .number({ error: 'Ingresa un número de 1 a 7.' })
    .int({ error: 'Ingresa un número de 1 a 7.' })
    .min(1, { error: 'Ingresa un número de 1 a 7.' })
    .max(7, { error: 'Ingresa un número de 1 a 7.' })
    .nullable()
    .optional(),
  activo: z.boolean().default(true),
});

export const esquemaPlan = z.object({
  id: z.string(),
  nombre: z.string(),
  precio: z.number(),
  duracionDias: z.number(),
  duracionMeses: z.number().nullable().optional(),
  visitasSemana: z.number().nullable().optional(),
  activo: z.boolean(),
  membresiasVigentes: z.number(),
});

// --- Socios -----------------------------------------------------------------

const camposSocio = {
  rut: esquemaRut,
  nombre: texto(1, 80, 'El nombre').transform(tituloDePersona),
  apellido: texto(1, 80, 'El apellido').transform(tituloDePersona),
  telefono: esquemaTelefono,
  email: esquemaEmail.nullable().default(null),
  fechaNacimiento: esquemaFecha.nullable().default(null),
  sexo: z.enum(SEXOS).nullable().default(null),
  /** Desde cuándo es socio del gimnasio. */
  fechaIngreso: esquemaFecha
    .refine((fecha) => fecha <= hoyEnChile(), { error: 'La fecha de ingreso no puede ser futura.' })
    .nullable()
    .default(null),
  aceptaWhatsapp: z.boolean(),
  aceptaCorreo: z.boolean(),
};

/** Reglas de consentimiento: aceptar correo exige un correo; WhatsApp exige un celular. */
function validarConsentimientos(
  datos: {
    aceptaCorreo: boolean;
    email: string | null;
    aceptaWhatsapp: boolean;
    telefono: string | null;
  },
  contexto: z.core.$RefinementCtx,
): void {
  if (datos.aceptaCorreo && datos.email === null) {
    contexto.addIssue({
      code: 'custom',
      path: ['aceptaCorreo'],
      message: 'Para aceptar avisos por correo, ingresa un correo.',
    });
  }
  if (datos.aceptaWhatsapp && (datos.telefono === null || !esCelular(datos.telefono))) {
    contexto.addIssue({
      code: 'custom',
      path: ['aceptaWhatsapp'],
      message: 'Para aceptar avisos por WhatsApp, el teléfono debe ser un celular.',
    });
  }
}

/**
 * El primer pago de un socio nuevo, que se registra con la fecha de hoy en el mismo paso del
 * alta. Sin él, el periodo que parte en `inicio` se da por pagado (un socio que llega con el
 * mes ya pagado) y no se anota ningún pago.
 */
export const esquemaPrimerPago = esquemaRegistrarPago.pick({
  monto: true,
  medio: true,
  referencia: true,
});

export const esquemaCrearSocio = z
  .strictObject({
    ...camposSocio,
    membresia: z.strictObject({
      planId: id,
      inicio: esquemaFecha,
      primerPago: esquemaPrimerPago.optional(),
    }),
    /**
     * Mandar al socio la invitación al cobro automático por correo, ya guardada el alta. No es su
     * consentimiento para cobrarle: eso lo da él en Mercado Pago.
     */
    invitarCobroAutomatico: z.boolean().optional(),
    /** Recepción confirma que, aunque haya un socio parecido, es otra persona. */
    confirmaNuevo: z.boolean().optional(),
    /** El envío de "Actualiza tus datos" del que sale el alta: se borra al crear al socio. */
    envio: z.strictObject({ id, veces: z.number().int().min(1) }).optional(),
  })
  .superRefine(validarConsentimientos);

/**
 * El RUT es opcional solo para poder editar a un socio con RUT pendiente; la API lo exige en los
 * demás y lo rechaza en esos. Apellido y teléfono pueden faltar solo en un socio que ya no los
 * tenía (importado): la API no deja borrar los que existen.
 */
export const esquemaEditarSocio = z
  .strictObject({
    ...camposSocio,
    rut: esquemaRut.optional(),
    apellido: z
      .string()
      .trim()
      .max(80, { error: 'El apellido es demasiado largo.' })
      .transform(tituloDePersona),
    telefono: esquemaTelefono.nullable(),
    activo: z.boolean(),
    /** Recepción confirma que el socio que respondió BAJA pidió volver a recibir WhatsApp. */
    confirmarPermisoWhatsapp: z.boolean().default(false),
    /** Lo mismo para quien pidió no recibir correos. */
    confirmarPermisoCorreo: z.boolean().default(false),
  })
  .superRefine(validarConsentimientos);

/** El RUT de un socio importado sin él. */
export const esquemaCompletarRut = z.strictObject({ rut: esquemaRut });
export type DatosCompletarRut = z.infer<typeof esquemaCompletarRut>;

/** Tope de la paginación: un número enorme desbordaría el OFFSET de la consulta. */
export const MAXIMO_PAGINA = 100_000;

const esquemaPagina = z.coerce.number().int().min(1).max(MAXIMO_PAGINA).default(1);

export const esquemaFiltrosSocios = z.strictObject({
  q: z.string().trim().max(80).optional(),
  activo: z.enum(['si', 'no', 'todos']).default('si'),
  estado: z.enum([...ESTADOS_COBRANZA, 'sin_membresia']).optional(),
  planId: z.uuid({ error: 'Identificador inválido.' }).optional(),
  /** Solo los socios a los que les falta el RUT. */
  rutPendiente: z.enum(['si']).optional(),
  /** Solo los socios con cobro automático activo o pausado. */
  cobroAutomatico: z.enum(['si']).optional(),
  /** Según la fecha de nacimiento: menores de 18, mayores, o los que no la tienen. */
  edad: z.enum(['menor', 'mayor', 'sin_fecha']).optional(),
  pagina: esquemaPagina,
});

export const esquemaSocioResumen = z.object({
  id: z.string(),
  /** Nulo mientras está pendiente: el provisorio de la base no sale de ella. */
  rut: z.string().nullable(),
  // Con valor por defecto: el panel puede publicarse antes que la API sin romper Socios.
  rutPendiente: z.boolean().default(false),
  nombre: z.string(),
  apellido: z.string(),
  telefono: z.string().nullable(),
  email: z.string().nullable(),
  activo: z.boolean(),
  plan: z.object({ id: z.string(), nombre: z.string(), precio: z.number() }).nullable(),
  /**
   * Lo que cuesta ponerse al día: todos los meses atrasados (a precio normal si es moroso)
   * o, si no debe nada, la renovación con su precio especial si lo tiene.
   */
  precioRenovacion: z.number().nullable(),
  /** Periodos (meses en los planes por meses) que ya empezaron sin pagarse. */
  mesesAdeudados: z.number(),
  vencimiento: z.string().nullable(),
  diasParaVencer: z.number().nullable(),
  estadoMembresia: z.enum(ESTADOS_MEMBRESIA).nullable(),
  estadoCobranza: z.enum(ESTADOS_COBRANZA).nullable(),
  /** Solo en la lista: días distintos que vino esta semana y el máximo de su plan. */
  visitasSemana: z.number().optional(),
  maximoVisitas: z.number().nullable().optional(),
});

export const esquemaListaSocios = z.object({
  socios: z.array(esquemaSocioResumen),
  total: z.number(),
  pagina: z.number(),
  porPagina: z.number(),
  /** Algún socio del gimnasio tiene cobro automático: solo entonces la lista ofrece el filtro. */
  hayConCobroAutomatico: z.boolean().default(false),
});

/**
 * El administrador confirma escribiendo el RUT del socio (se normaliza y se valida aquí) o, si
 * el RUT está pendiente, su nombre y apellido.
 */
export const esquemaEliminarDatosSocio = z
  .strictObject({
    rut: esquemaRut.optional(),
    nombreCompleto: z.string().trim().min(1).max(200).optional(),
  })
  .refine((datos) => (datos.rut === undefined) !== (datos.nombreCompleto === undefined), {
    error: 'Confirma con el RUT o con el nombre completo.',
  });
export const esquemaResultadoEliminarDatos = z.object({
  resultado: z.enum(['borrado', 'anonimizado']),
});
export type DatosEliminarSocio = z.infer<typeof esquemaEliminarDatosSocio>;
export type ResultadoEliminarDatos = z.infer<typeof esquemaResultadoEliminarDatos>;

export const esquemaUltimoRecordatorio = z.object({
  /** Día en Chile en que salió o, si no salió, en que debía salir. */
  fecha: z.string(),
  canal: z.enum(CANALES_AVISO).nullable(),
  estado: z.enum(ESTADOS_RECORDATORIO),
  tipo: z.enum(TIPOS_AVISO),
  /** Por qué no salió, si quedó omitido (por ejemplo, "sin canal autorizado"). */
  motivoOmision: z.string().nullable(),
  /**
   * Lo que Meta avisó de un WhatsApp; null si es un correo o no hay noticias. Con valor por
   * defecto: el panel puede publicarse antes que la API.
   */
  entrega: z.enum(['entregado', 'no_llego']).nullable().default(null),
});

export const esquemaSocioDetalle = esquemaSocioResumen.extend({
  fechaIngreso: z.string().nullable(),
  sexo: z.enum(SEXOS).nullable(),
  fechaNacimiento: z.string().nullable(),
  aceptaWhatsapp: z.boolean(),
  aceptaWhatsappEn: z.string().nullable(),
  /** Cuándo respondió BAJA; `null` por defecto porque el panel puede publicarse antes. */
  whatsappBajaEn: z.string().nullable().default(null),
  aceptaCorreo: z.boolean(),
  aceptaCorreoEn: z.string().nullable(),
  /** Cuándo pidió no recibir correos; `null` por defecto, como `whatsappBajaEn`. */
  correoBajaEn: z.string().nullable().default(null),
  /** La constancia más reciente de que un adulto autorizó sus datos; `fecha` es la respuesta. */
  autorizacionDatos: z
    .object({
      adulto: z.string(),
      relacion: z.enum(RELACIONES),
      correoMenor: z.string().nullable().default(null),
      fecha: z.string(),
      via: z.enum(VIAS_AUTORIZACION),
    })
    .nullable()
    .default(null),
  /** El cobro automático de su membresía: el vigente o, si no hay, el último que se canceló. */
  cobroAutomatico: esquemaCobroAutomaticoSocio.nullable().default(null),
  /**
   * Se le puede mandar la invitación al cobro automático: la opción está disponible para él (la
   * misma regla de su página de pago) y tiene correo con consentimiento.
   */
  puedeInvitarCobroAutomatico: z.boolean().default(false),
  /** El mismo dato que muestra Morosos. */
  ultimoRecordatorio: esquemaUltimoRecordatorio.nullable().default(null),
  membresia: z
    .object({
      id: z.string(),
      inicio: z.string(),
      vencimiento: z.string(),
      /** Día del mes en que vence (planes por meses). */
      diaPago: z.number().optional(),
      estado: z.enum(ESTADOS_MEMBRESIA),
      plan: z.object({ id: z.string(), nombre: z.string(), precio: z.number() }),
      /** Si tiene pagos sin anular. Por defecto sí: es lo que menos cambia. */
      tienePagos: z.boolean().default(true),
      precioEspecial: z.object({ monto: z.number(), motivo: z.string() }).nullable(),
      /** Lo que debe hoy, con la cuenta hecha por la API (usa los días de gracia del gimnasio). */
      deuda: z.object({
        periodos: z.number(),
        precioPorPeriodo: z.number(),
        total: z.number(),
      }),
      congelamiento: z.object({ desde: z.string(), motivo: z.string() }).nullable(),
    })
    .nullable(),
});

/** Un socio que se parece a quien se quiere inscribir. */
export const esquemaSocioParecido = z.object({
  id: z.string(),
  nombre: z.string(),
  apellido: z.string(),
  /** Nulo mientras está pendiente. */
  rut: z.string().nullable(),
  activo: z.boolean(),
  /** El plan de su membresía no terminada. */
  plan: z.string().nullable(),
  coincide: z.array(z.enum(COINCIDENCIAS)),
});
export type SocioParecido = z.infer<typeof esquemaSocioParecido>;

/** La respuesta del alta: el socio y, si se pidió invitarlo al cobro automático, cómo resultó. */
export const esquemaRespuestaAltaSocio = z.object({
  socio: esquemaSocioDetalle,
  invitacionCobroAutomatico: esquemaResultadoInvitacion.optional(),
});

/** Precio acordado con un socio, en vez del precio del plan. */
export const esquemaPrecioEspecial = z.strictObject({
  monto: esquemaPesos.refine((monto) => monto > 0, { error: 'El precio debe ser mayor que cero.' }),
  motivo: texto(1, 120, 'El motivo'),
});
export type DatosPrecioEspecial = z.infer<typeof esquemaPrecioEspecial>;

/** Congelar una membresía desde una fecha (hoy o anterior). */
export const esquemaCongelar = z.strictObject({
  desde: esquemaFecha,
  motivo: texto(1, 120, 'El motivo'),
  /** El que mostró la pantalla: si ya no coincide, la API no cambia nada. */
  vencimientoEsperado: esquemaFecha.optional(),
});

/** Lo que se pide al mover un vencimiento sin un pago: ver `previsionDeAjuste`. */
export const esquemaAjustePedido = z.discriminatedUnion('tipo', [
  z.strictObject({ tipo: z.literal('meses'), meses: z.number().int().positive() }),
  z.strictObject({ tipo: z.literal('dias'), desde: esquemaFecha, hasta: esquemaFecha }),
  z.strictObject({ tipo: z.literal('fecha'), vencimiento: esquemaFecha }),
]);

export const esquemaAjustarVencimiento = z.strictObject({
  ajuste: esquemaAjustePedido,
  vencimientoEsperado: esquemaFecha,
  motivo: esquemaCongelar.shape.motivo,
});
export type DatosAjustarVencimiento = z.infer<typeof esquemaAjustarVencimiento>;

/** Cómo se anota un vencimiento movido sin un pago. */
export const TIPOS_AJUSTE_VENCIMIENTO = [
  'meses_no_cobrados',
  'reactivacion',
  'correccion',
] as const;
export type TipoAjusteVencimiento = (typeof TIPOS_AJUSTE_VENCIMIENTO)[number];

/** Una línea del historial de la ficha. Las personas van por su nombre. */
export const esquemaAjusteDeVencimiento = z.object({
  id,
  tipo: z.enum(TIPOS_AJUSTE_VENCIMIENTO),
  creadoEn: z.string(),
  vencimientoAnterior: esquemaFecha,
  vencimientoNuevo: esquemaFecha,
  /** Lo que se dejó de cobrar: los dos o ninguno. */
  desde: esquemaFecha.nullable(),
  hasta: esquemaFecha.nullable(),
  ingresos: z.number().int(),
  motivo: z.string(),
  solicitadoPor: z.string().nullable(),
  registradoPor: z.string(),
});
export type AjusteDeVencimiento = z.infer<typeof esquemaAjusteDeVencimiento>;

/** Para avisar antes de guardar si el socio vino en las fechas que no se le cobrarán. */
export const esquemaTramoDeIngresos = z.strictObject({ desde: esquemaFecha, hasta: esquemaFecha });
export const esquemaIngresosDelTramo = z.object({ ingresos: z.number().int() });
export type IngresosDelTramo = z.infer<typeof esquemaIngresosDelTramo>;

/** Plan para un socio que no tiene ninguno vigente. */
export const esquemaAsignarPlan = z.strictObject({ planId: id, inicio: esquemaFecha });

/**
 * Cambiar el plan o la fecha de inicio de la membresía vigente. `vencimientoEsperado` es el
 * que mostró la pantalla: si ya no coincide, la API no cambia nada.
 */
export const esquemaCambiarPlan = z.strictObject({
  planId: id,
  inicio: esquemaFecha,
  vencimientoEsperado: esquemaFecha,
  /** El precio especial confirmado: obligatorio si lo tiene y cambia la duración. */
  precioEspecial: esquemaPesos
    .refine((monto) => monto > 0, { error: 'El precio debe ser mayor que cero.' })
    .optional(),
});
export type DatosCambiarPlan = z.infer<typeof esquemaCambiarPlan>;

// --- Dashboard --------------------------------------------------------------

const cantidadYMonto = { socios: z.number(), monto: z.number() };

/** Dinero del gimnasio: solo para quien puede ver reportes (admin). */
const esquemaFinanzas = z.object({
  ingresosMes: z.number(),
  ingresosMismoPeriodoAnterior: z.number(),
  /** En %, con un decimal; null si el período anterior no tuvo ingresos. */
  variacion: z.number().nullable(),
  /** Últimos 6 meses, del más antiguo al actual. `mes` es el día 1 de cada mes. */
  meses: z.array(z.object({ mes: z.string(), monto: z.number() })),
  porMedio: z.object({
    efectivo: z.number(),
    transferencia: z.number(),
    tarjeta: z.number(),
    link: z.number(),
  }),
  /**
   * Estimación del mes: lo que vence de hoy a fin de mes y, sumado a lo cobrado, lo
   * esperado. Opcional: una API anterior no la envía.
   */
  proyeccion: z
    .object({
      porVencer: z.object(cantidadYMonto),
      esperado: z.number(),
      porPlan: z.array(z.object({ plan: z.string(), ...cantidadYMonto })),
    })
    .optional(),
});

/** Fórmulas en docs/superpowers/specs/2026-11-27-dashboard-ejecutivo.md. */
export const esquemaResumenDashboard = z.object({
  hoy: z.string(),
  /** `hoy` es null mientras el gimnasio no haya registrado ningún ingreso. */
  asistencia: z.object({ hoy: z.number().nullable(), conDeudaHoy: z.number() }),
  sociosActivos: z.number(),
  sociosInactivos: z.number(),
  sociosNuevosMes: z.number(),
  porEstado: z.object({
    al_dia: z.number(),
    por_vencer: z.number(),
    vencido: z.number(),
    moroso: z.number(),
    congelado: z.number(),
    sin_membresia: z.number(),
  }),
  renovacionesPendientes: z.object(cantidadYMonto),
  /** Por estado, cuántos son y cuánto pagan al renovar. */
  porCobrar: z
    .object({
      por_vencer: z.object(cantidadYMonto),
      vencido: z.object(cantidadYMonto),
      moroso: z.object(cantidadYMonto),
    })
    .optional(),
  vencenEnSieteDias: z.object({
    ...cantidadYMonto,
    proximos: z.array(
      z.object({
        socioId: z.string(),
        nombre: z.string(),
        plan: z.string(),
        precio: z.number(),
        vencimiento: z.string(),
      }),
    ),
  }),
  alertas: z.object({ morososAntiguos: z.number(), avisosFallidos: z.number() }),
  finanzas: esquemaFinanzas.nullable(),
});

// --- Por cobrar ---------------------------------------------------------------

export const ESTADOS_POR_COBRAR = ['por_vencer', 'vencido', 'moroso'] as const;

export const esquemaFiltrosPorCobrar = z.strictObject({
  estado: z.enum(ESTADOS_POR_COBRAR).optional(),
});

/** Los más urgentes: lo que vence primero y después los atrasos más recientes. */
export const esquemaPorCobrar = z.object({
  socios: z.array(
    z.object({
      id: z.string(),
      nombre: z.string(),
      apellido: z.string(),
      telefono: z.string().nullable(),
      aceptaWhatsapp: z.boolean(),
      plan: z.string(),
      vencimiento: z.string(),
      diasParaVencer: z.number(),
      estadoCobranza: z.enum(ESTADOS_POR_COBRAR),
      /** Lo que cuesta ponerse al día (o renovar, si todavía no debe). */
      monto: z.number(),
    }),
  ),
  total: z.number(),
});

// --- Morosos ----------------------------------------------------------------

/** Tramos por días de atraso. */
export const TRAMOS_ATRASO = ['todos', 'hasta15', 'de16a30', 'mas30'] as const;
export type TramoAtraso = (typeof TRAMOS_ATRASO)[number];

export const esquemaFiltrosMorosos = z.strictObject({
  atraso: z.enum(TRAMOS_ATRASO).default('todos'),
  pagina: esquemaPagina,
});

export const esquemaTotalMorosos = z.object({ total: z.number() });

export const esquemaMoroso = z.object({
  id: z.string(),
  nombre: z.string(),
  apellido: z.string(),
  telefono: z.string().nullable(),
  email: z.string().nullable(),
  plan: z.object({ id: z.string(), nombre: z.string() }),
  vencimiento: z.string(),
  diasAtraso: z.number(),
  /** Meses (periodos) que ya empezaron sin pagarse. */
  mesesAdeudados: z.number(),
  /** Lo que debe en total: esos meses a precio normal (pierde el precio especial). */
  montoAdeudado: z.number(),
  aceptaWhatsapp: z.boolean(),
  ultimoRecordatorio: esquemaUltimoRecordatorio.nullable(),
});

export const esquemaListaMorosos = z.object({
  morosos: z.array(esquemaMoroso),
  total: z.number(),
  pagina: z.number(),
  porPagina: z.number(),
  /** Todos los morosos por tramo, sin importar el filtro. */
  resumen: z
    .object({
      todos: z.object({ socios: z.number(), monto: z.number() }),
      hasta15: z.object({ socios: z.number(), monto: z.number() }),
      de16a30: z.object({ socios: z.number(), monto: z.number() }),
      mas30: z.object({ socios: z.number(), monto: z.number() }),
    })
    .optional(),
});

// --- Configuración del gimnasio (admin) -------------------------------------

const diasEntre = (minimo: number, maximo: number) => {
  const error = `Ingresa un número entero de días entre ${minimo} y ${maximo}.`;
  return z.number({ error }).int({ error }).min(minimo, { error }).max(maximo, { error });
};

/** Los mismos rangos que exigen los CHECK de la tabla gimnasios. */
export const esquemaConfiguracionEntrada = z.strictObject({
  diasAviso: diasEntre(1, 15),
  diasGracia: diasEntre(0, 30),
  /** No registrar el ingreso a quien tiene deuda, no tiene plan o está inactivo. Sin él, no cambia. */
  bloquearIngresoConDeuda: z.boolean().optional(),
});

export const esquemaConfiguracion = z.object({
  diasAviso: z.number(),
  diasGracia: z.number(),
  bloquearIngresoConDeuda: z.boolean().optional(),
});

/** Los dos tamaños del ícono de Mi carnet y lo máximo que pesa cada uno al guardarlo. */
export const LADOS_ICONO = [192, 512] as const;
export const MAXIMO_ICONO = { 192: 153_600, 512: 819_200 } as const;
export const MENSAJE_IMAGEN_NO_USABLE = 'No pudimos usar esa imagen. Prueba con otro PNG o JPG.';

/** Un PNG en base64. El largo se revisa primero: lo que no cabe ni se decodifica. */
const imagenEnBase64 = (lado: (typeof LADOS_ICONO)[number]) => {
  const error = MENSAJE_IMAGEN_NO_USABLE;
  const largoMaximo = Math.ceil(MAXIMO_ICONO[lado] / 3) * 4;
  return z.string({ error }).max(largoMaximo, { error, abort: true }).pipe(z.base64({ error }));
};

export const esquemaLogoEntrada = z.strictObject({
  icono192: imagenEnBase64(192),
  icono512: imagenEnBase64(512),
});

/** `logo` es el ícono de 192 como `data:image/png;base64,…`, o `null` si no hay. */
export const esquemaLogo = z.object({ logo: z.string().nullable() });

export type DatosCrearGimnasio = z.infer<typeof esquemaCrearGimnasio>;
export type DatosEditarGimnasio = z.infer<typeof esquemaEditarGimnasio>;
export type Gimnasio = z.infer<typeof esquemaGimnasio>;
export type GimnasioCreado = z.infer<typeof esquemaGimnasioCreado>;
export type DatosCrearUsuario = z.infer<typeof esquemaCrearUsuario>;
export type DatosEditarUsuario = z.infer<typeof esquemaEditarUsuario>;
export type Usuario = z.infer<typeof esquemaUsuario>;
export type UsuarioCreado = z.infer<typeof esquemaUsuarioCreado>;
export type DatosPlan = z.infer<typeof esquemaPlanEntrada>;
export type Plan = z.infer<typeof esquemaPlan>;
export type DatosCrearSocio = z.infer<typeof esquemaCrearSocio>;
export type DatosEditarSocio = z.infer<typeof esquemaEditarSocio>;
export type FiltrosSocios = z.infer<typeof esquemaFiltrosSocios>;
export type SocioResumen = z.infer<typeof esquemaSocioResumen>;
export type ListaSocios = z.infer<typeof esquemaListaSocios>;
export type SocioDetalle = z.infer<typeof esquemaSocioDetalle>;
export type ResumenDashboard = z.infer<typeof esquemaResumenDashboard>;
export type FiltrosMorosos = z.infer<typeof esquemaFiltrosMorosos>;
export type FiltrosPorCobrar = z.infer<typeof esquemaFiltrosPorCobrar>;
export type PorCobrar = z.infer<typeof esquemaPorCobrar>;
export type UltimoRecordatorio = z.infer<typeof esquemaUltimoRecordatorio>;
export type Moroso = z.infer<typeof esquemaMoroso>;
export type ListaMorosos = z.infer<typeof esquemaListaMorosos>;
export type DatosConfiguracion = z.infer<typeof esquemaConfiguracionEntrada>;
export type Configuracion = z.infer<typeof esquemaConfiguracion>;
export type DatosLogo = z.infer<typeof esquemaLogoEntrada>;
export type Logo = z.infer<typeof esquemaLogo>;
