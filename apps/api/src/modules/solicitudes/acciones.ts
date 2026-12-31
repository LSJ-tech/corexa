import { createHash } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  esquemaCongelar,
  esquemaFecha,
  esquemaOpcionCongelarConDeuda,
  esquemaPlanEntrada,
  esquemaPrecioEspecial,
  hoyEnChile,
  mesesSinPagar,
  type CrearSolicitud,
  type FechaISO,
  type OpcionCongelarConDeuda,
  type TipoSolicitud,
} from '@corexa/shared';
import { z } from 'zod';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, noEncontrado } from '../../lib/errores.js';
import { registrarIngresoDePanel } from '../asistencia/ingreso-panel.js';
import { bloqueaIngreso } from '../asistencia/servicio.js';
import { crearPlan, editarPlan, MENSAJE_PLAN_CAMBIO } from '../planes/servicio.js';
import { anularPago } from '../pagos/servicio.js';
import {
  cambiarPrecioEspecial,
  congelarMembresia,
  reactivarMembresia,
} from '../socios/acciones-membresia.js';
import { ajustarVencimiento, comoAjustable } from '../socios/ajustes-vencimiento.js';
import { MENSAJE_MEMBRESIA_CAMBIO, type Quien } from '../socios/membresia-bloqueada.js';

/**
 * Lo que cada tipo de solicitud pide y cómo se ejecuta. Pedir y aprobar usan **las mismas
 * funciones que las rutas directas**: al pedir se ensaya la acción y se deshace (para que quien
 * pide reciba el mismo error que recibiría el administrador); al aprobar, se ejecuta.
 */

type Json = string | number | boolean | null | Json[] | { [clave: string]: Json };

/** Una solicitud lista para ensayarse o ejecutarse (viene de pedirla o de la fila guardada). */
export interface AccionPedida {
  tipo: TipoSolicitud;
  entidadId: string;
  socioId: string | null;
  datos: unknown;
  motivo: string;
  solicitanteId: string;
}

export interface Objetivo {
  entidadId: string;
  socioId: string | null;
  /** Lo pedido (sin texto libre), solo en los tipos de la etapa 3. */
  datos: { [clave: string]: Json } | null;
}

export const MENSAJE_ACTIVO_DE_PLAN = 'Activar o desactivar un plan lo hace un administrador.';
const MENSAJE_DATOS_INVALIDOS = 'Los datos de esta solicitud ya no son válidos. Pide de nuevo.';

/**
 * Identificador estable de "crear un plan con este nombre" (sin distinguir mayúsculas ni espacios
 * repetidos), para la regla de una sola solicitud pendiente por tipo y entidad.
 */
export function idDeNombreDePlan(nombre: string): string {
  const normal = nombre.trim().replace(/\s+/g, ' ').toLocaleLowerCase('es-CL');
  const h = createHash('md5').update(`crear_plan:${normal}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * Toma el bloqueo del socio, el mismo de `eliminar_datos_socio` y del registro de ingresos: una
 * solicitud no puede confirmarse a medias de una eliminación (su motivo quedaría sin redactar).
 * Devuelve false si el socio ya no existe o sus datos ya se eliminaron.
 */
export async function socioDisponible(tx: ClienteTx, socioId: string): Promise<boolean> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${socioId}, 0))`;
  const socio = await tx.socio.findUnique({
    where: { id: socioId, eliminadoEn: null },
    select: { id: true },
  });
  return socio !== null;
}

/** La membresía vigente del socio, para guardar su huella al pedir. */
async function membresiaVigente(tx: ClienteTx, socioId: string) {
  if (!(await socioDisponible(tx, socioId))) throw noEncontrado('No encontramos ese socio.');
  const membresia = await tx.membresia.findFirst({
    where: { socioId, estado: { not: 'terminada' } },
    select: {
      id: true,
      planId: true,
      precioEspecial: true,
      inicio: true,
      vencimiento: true,
      diaPago: true,
      estado: true,
      plan: { select: { duracionDias: true, duracionMeses: true } },
    },
  });
  if (membresia === null) throw conflicto('Este socio no tiene un plan vigente.');
  return membresia;
}

/**
 * Hasta qué día quedaría sin cobrar al pedir meses: resuelta la solicitud, ya no se puede
 * calcular. Null si esos meses no se deben (el ensayo lo rechaza).
 */
function finDeLosMeses(
  membresia: Awaited<ReturnType<typeof membresiaVigente>>,
  opcion: OpcionCongelarConDeuda,
  hoy: FechaISO,
): FechaISO | null {
  if (opcion.tipo !== 'meses') return null;
  const debidos = mesesSinPagar(comoAjustable(membresia, membresia.plan), hoy);
  return debidos[opcion.meses - 1]?.hasta ?? null;
}

/** Comprueba que lo pedido existe en el gimnasio y tiene sentido pedirlo; devuelve su huella. */
export async function objetivoDe(
  tx: ClienteTx,
  datos: CrearSolicitud,
  gimnasioId: string,
  ahora: Date,
): Promise<Objetivo> {
  switch (datos.tipo) {
    case 'anular_pago': {
      const pago = await tx.pago.findUnique({
        where: { id: datos.pagoId },
        select: { id: true, anulado: true, membresia: { select: { socioId: true } } },
      });
      if (pago === null || !(await socioDisponible(tx, pago.membresia.socioId))) {
        throw noEncontrado('No encontramos ese pago.');
      }
      if (pago.anulado) throw conflicto('Este pago ya está anulado');
      return { entidadId: pago.id, socioId: pago.membresia.socioId, datos: null };
    }
    case 'autorizar_ingreso': {
      if (!(await socioDisponible(tx, datos.socioId))) {
        throw noEncontrado('No encontramos ese socio.');
      }
      if (!(await bloqueaIngreso(tx, gimnasioId))) {
        throw conflicto('No hace falta autorización: este gimnasio no bloquea ingresos.');
      }
      return { entidadId: datos.socioId, socioId: datos.socioId, datos: null };
    }
    case 'crear_plan':
      return {
        entidadId: idDeNombreDePlan(datos.plan.nombre),
        socioId: null,
        datos: { plan: datos.plan },
      };
    case 'editar_plan': {
      const actual = await tx.plan.findUnique({
        where: { id: datos.planId },
        select: { actualizadoEn: true },
      });
      if (actual === null) throw noEncontrado('No encontramos ese plan.');
      return {
        entidadId: datos.planId,
        socioId: null,
        datos: { plan: datos.plan, versionPlan: actual.actualizadoEn.toISOString() },
      };
    }
    case 'precio_especial': {
      const membresia = await membresiaVigente(tx, datos.socioId);
      if (datos.monto === null && membresia.precioEspecial === null) {
        throw conflicto('Este socio no tiene precio especial.');
      }
      return {
        entidadId: datos.socioId,
        socioId: datos.socioId,
        // El precio se pide para un plan: si el socio cambia de plan, ya no corresponde.
        datos: { monto: datos.monto, membresiaId: membresia.id, planId: membresia.planId },
      };
    }
    case 'congelar': {
      const membresia = await membresiaVigente(tx, datos.socioId);
      return {
        entidadId: datos.socioId,
        socioId: datos.socioId,
        datos: { desde: datos.desde, membresiaId: membresia.id },
      };
    }
    case 'reactivar': {
      const membresia = await membresiaVigente(tx, datos.socioId);
      return {
        entidadId: datos.socioId,
        socioId: datos.socioId,
        datos: { membresiaId: membresia.id },
      };
    }
    case 'congelar_con_deuda': {
      const membresia = await membresiaVigente(tx, datos.socioId);
      return {
        entidadId: datos.socioId,
        socioId: datos.socioId,
        datos: {
          opcion: datos.opcion,
          vencimientoEsperado: datos.vencimientoEsperado,
          hasta: finDeLosMeses(membresia, datos.opcion, hoyEnChile(ahora)),
          membresiaId: membresia.id,
        },
      };
    }
    case 'cambiar_vencimiento': {
      const membresia = await membresiaVigente(tx, datos.socioId);
      return {
        entidadId: datos.socioId,
        socioId: datos.socioId,
        datos: {
          vencimiento: datos.vencimiento,
          vencimientoEsperado: datos.vencimientoEsperado,
          membresiaId: membresia.id,
        },
      };
    }
  }
}

const membresiaId = z.uuid();
/** Lo que se guardó al pedir, vuelto a validar al ejecutar: la fila no se da por buena. */
const DATOS_GUARDADOS = {
  crear_plan: z.object({ plan: esquemaPlanEntrada }),
  editar_plan: z.object({
    plan: esquemaPlanEntrada,
    versionPlan: z.string().refine((v) => !Number.isNaN(Date.parse(v))),
  }),
  precio_especial: z.object({
    monto: esquemaPrecioEspecial.shape.monto.nullable(),
    membresiaId,
    // Las solicitudes pendientes de antes no lo guardaron.
    planId: z.uuid().optional(),
  }),
  congelar: z.object({ desde: esquemaCongelar.shape.desde, membresiaId }),
  reactivar: z.object({ membresiaId }),
  congelar_con_deuda: z.object({
    opcion: esquemaOpcionCongelarConDeuda,
    vencimientoEsperado: esquemaFecha,
    hasta: esquemaFecha.nullable(),
    membresiaId,
  }),
  cambiar_vencimiento: z.object({
    vencimiento: esquemaFecha,
    vencimientoEsperado: esquemaFecha,
    membresiaId,
  }),
} as const;

type DatosDe<T extends keyof typeof DATOS_GUARDADOS> = z.infer<(typeof DATOS_GUARDADOS)[T]>;

/** Lo guardado al pedir, o null si ya no pasa el esquema (para mostrarlo sin fallar). */
export function leerDatosGuardados<T extends keyof typeof DATOS_GUARDADOS>(
  tipo: T,
  datos: unknown,
): DatosDe<T> | null {
  const r = DATOS_GUARDADOS[tipo].safeParse(datos);
  return r.success ? (r.data as DatosDe<T>) : null;
}

function datosGuardados<T extends keyof typeof DATOS_GUARDADOS>(
  tipo: T,
  datos: unknown,
): DatosDe<T> {
  const leidos = leerDatosGuardados(tipo, datos);
  if (leidos === null) throw conflicto(MENSAJE_DATOS_INVALIDOS);
  return leidos;
}

/** Lo pedido en las solicitudes que mueven un vencimiento o congelan a quien debe. */
export interface CambioDeVencimiento {
  cambio: OpcionCongelarConDeuda | { tipo: 'fecha'; vencimiento: FechaISO };
  vencimientoEsperado: FechaISO;
  membresiaId: string;
  /** Solo al pedir meses. */
  hasta: FechaISO | null;
}

export function leerCambioDeVencimiento(tipo: string, datos: unknown): CambioDeVencimiento | null {
  if (tipo === 'congelar_con_deuda') {
    const leidos = leerDatosGuardados('congelar_con_deuda', datos);
    if (leidos === null) return null;
    const { opcion, ...resto } = leidos;
    return { cambio: opcion, ...resto };
  }
  const leidos = leerDatosGuardados('cambiar_vencimiento', datos);
  if (leidos === null) return null;
  const { vencimiento, ...resto } = leidos;
  return { cambio: { tipo: 'fecha', vencimiento }, hasta: null, ...resto };
}

/** Congela a quien debe o mueve su vencimiento, con las reglas de la ruta del administrador. */
async function ejecutarCambioDeVencimiento(
  tx: ClienteTx,
  accion: AccionPedida,
  quien: Omit<Quien, 'socioId' | 'membresiaEsperadaId'>,
  hoy: FechaISO,
): Promise<void> {
  const pedido = leerCambioDeVencimiento(accion.tipo, accion.datos);
  if (pedido === null) throw conflicto(MENSAJE_DATOS_INVALIDOS);
  const { cambio, vencimientoEsperado } = pedido;
  const comun = {
    ...quien,
    socioId: accion.entidadId,
    membresiaEsperadaId: pedido.membresiaId,
    vencimientoEsperado,
    motivo: accion.motivo,
    hoy,
  };
  if (cambio.tipo === 'congelar') {
    // Esta solicitud la resuelve solo un administrador.
    await congelarMembresia(tx, { ...comun, desde: cambio.desde, permiteDeuda: true });
    return;
  }
  await ajustarVencimiento(tx, { ...comun, ajuste: cambio });
}

/**
 * Las solicitudes de precio especial de antes no guardaron el plan: si la membresía se editó
 * (esa edición no existía cuando se pidieron), ya no corresponden.
 */
async function exigirSinEdiciones(tx: ClienteTx, membresia: string): Promise<void> {
  const ediciones = await tx.auditoria.count({
    where: { accion: ACCIONES_AUDITORIA.MEMBRESIA_EDITAR, entidadId: membresia },
  });
  if (ediciones > 0) throw conflicto(MENSAJE_MEMBRESIA_CAMBIO);
}

/** Ejecuta lo pedido con las mismas funciones que usan las rutas directas. */
export async function ejecutarAccion(
  tx: ClienteTx,
  accion: AccionPedida,
  p: { gimnasioId: string; usuarioId: string; ahora: Date },
): Promise<void> {
  const quien = {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    solicitadoPorId: accion.solicitanteId,
  };
  const hoy = hoyEnChile(p.ahora);
  switch (accion.tipo) {
    case 'anular_pago':
      await anularPago(tx, { ...quien, pagoId: accion.entidadId, motivo: accion.motivo });
      return;
    case 'autorizar_ingreso':
      await registrarIngresoDePanel(tx, {
        gimnasioId: p.gimnasioId,
        socioId: accion.entidadId,
        usuarioId: p.usuarioId,
        confirmarInactivo: true,
        autorizacion: { motivo: accion.motivo },
        solicitadoPorId: accion.solicitanteId,
        ahora: p.ahora,
      });
      return;
    case 'crear_plan': {
      const { plan } = datosGuardados('crear_plan', accion.datos);
      // El entrenador no pide planes inactivos: un plan nuevo siempre nace activo.
      if (!plan.activo)
        throw errorDeValidacion([{ campo: 'plan.activo', mensaje: MENSAJE_ACTIVO_DE_PLAN }]);
      await crearPlan(tx, { ...quien, datos: plan });
      return;
    }
    case 'editar_plan': {
      const { plan, versionPlan } = datosGuardados('editar_plan', accion.datos);
      const actual = await tx.plan.findUnique({ where: { id: accion.entidadId } });
      if (actual === null) throw noEncontrado('No encontramos ese plan.');
      const version = new Date(versionPlan);
      if (actual.actualizadoEn.getTime() !== version.getTime())
        throw conflicto(MENSAJE_PLAN_CAMBIO);
      // Activar o desactivar no se pide: queda como está hoy.
      if (plan.activo !== actual.activo) {
        throw errorDeValidacion([{ campo: 'plan.activo', mensaje: MENSAJE_ACTIVO_DE_PLAN }]);
      }
      await editarPlan(tx, {
        ...quien,
        id: accion.entidadId,
        datos: plan,
        versionEsperada: version,
      });
      return;
    }
    case 'precio_especial': {
      const {
        monto,
        membresiaId: esperada,
        planId,
      } = datosGuardados('precio_especial', accion.datos);
      if (planId === undefined) await exigirSinEdiciones(tx, esperada);
      await cambiarPrecioEspecial(tx, {
        ...quien,
        socioId: accion.entidadId,
        membresiaEsperadaId: esperada,
        ...(planId === undefined ? {} : { planEsperadoId: planId }),
        nuevo: monto === null ? null : { monto, motivo: accion.motivo },
      });
      return;
    }
    case 'congelar': {
      const { desde, membresiaId: esperada } = datosGuardados('congelar', accion.datos);
      await congelarMembresia(tx, {
        ...quien,
        socioId: accion.entidadId,
        membresiaEsperadaId: esperada,
        desde,
        motivo: accion.motivo,
        hoy,
        // A quien debe se pide con `congelar_con_deuda`, que solo resuelve un administrador.
        permiteDeuda: false,
        vencimientoEsperado: undefined,
      });
      return;
    }
    case 'reactivar': {
      const { membresiaId: esperada } = datosGuardados('reactivar', accion.datos);
      await reactivarMembresia(tx, {
        ...quien,
        socioId: accion.entidadId,
        membresiaEsperadaId: esperada,
        hoy,
      });
      return;
    }
    case 'congelar_con_deuda':
    case 'cambiar_vencimiento':
      await ejecutarCambioDeVencimiento(tx, accion, quien, hoy);
      return;
  }
}

/**
 * Prueba la acción como si se aprobara y la deshace: quien pide recibe al pedir el mismo error
 * que recibiría el administrador, sin que quede nada escrito. El orden importa: un error de base
 * deja la transacción abortada hasta el `ROLLBACK TO`.
 */
export async function ensayarAccion(
  tx: ClienteTx,
  accion: AccionPedida,
  p: { gimnasioId: string; usuarioId: string; ahora: Date },
): Promise<void> {
  await tx.$executeRaw`SAVEPOINT ensayo_solicitud`;
  try {
    await ejecutarAccion(tx, accion, p);
  } finally {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT ensayo_solicitud`;
    await tx.$executeRaw`RELEASE SAVEPOINT ensayo_solicitud`;
  }
}
