import {
  dateAFecha,
  hoyEnChile,
  previsionDeAjuste,
  TIPOS_DE_VENCIMIENTO,
  type DetalleSolicitud,
  type FechaISO,
  type VistaPlan,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { planAGuardar } from '../planes/servicio.js';
import { calcularReactivacion } from '../socios/acciones-membresia.js';
import { comoAjustable, ingresosDelTramo } from '../socios/ajustes-vencimiento.js';
import { resumenDeSocio } from '../socios/consultas.js';
import {
  leerCambioDeVencimiento,
  leerDatosGuardados,
  type CambioDeVencimiento,
} from './acciones.js';

/**
 * Lo que el aprobador ve de una solicitud de la etapa 3: lo pedido y, mientras espera, los datos
 * de hoy. Las dos consultas son por lote (planes por id, membresías vigentes por socio), no una
 * por solicitud.
 */

export interface FilaDetalle {
  id: string;
  tipo: string;
  estado: string;
  expiraEn: Date;
  entidadId: string;
  socioId: string | null;
  datos: unknown;
}

const DE_VENCIMIENTO = new Set<string>(TIPOS_DE_VENCIMIENTO);
const TIPOS_DE_MEMBRESIA = new Set([
  'precio_especial',
  'congelar',
  'reactivar',
  ...TIPOS_DE_VENCIMIENTO,
]);

interface PlanGuardado {
  nombre: string;
  precio: number;
  duracionDias: number;
  duracionMeses: number | null;
  visitasSemana: number | null;
  activo: boolean;
}

const vistaDe = (p: PlanGuardado): VistaPlan => ({
  nombre: p.nombre,
  precio: p.precio,
  duracionDias: p.duracionDias,
  duracionMeses: p.duracionMeses,
  visitasSemana: p.visitasSemana,
  activo: p.activo,
});

const esPendiente = (f: FilaDetalle, ahora: Date) =>
  f.estado === 'pendiente' && f.expiraEn.getTime() > ahora.getTime();

function leerPlanes(tx: ClienteTx, ids: string[]) {
  if (ids.length === 0) return Promise.resolve([]);
  return tx.plan.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      nombre: true,
      precio: true,
      duracionDias: true,
      duracionMeses: true,
      visitasSemana: true,
      activo: true,
    },
  });
}

function leerMembresias(tx: ClienteTx, socioIds: string[]) {
  if (socioIds.length === 0) return Promise.resolve([]);
  return tx.membresia.findMany({
    where: { socioId: { in: socioIds }, estado: { not: 'terminada' } },
    select: {
      id: true,
      socioId: true,
      inicio: true,
      vencimiento: true,
      diaPago: true,
      estado: true,
      congeladaDesde: true,
      precioEspecial: true,
      planId: true,
      plan: { select: { nombre: true, precio: true, duracionDias: true, duracionMeses: true } },
    },
  });
}

/** Lo que hay hoy en la base, para comparar con lo pedido. */
interface Hoy {
  ahora: Date;
  planPorId: Map<string, Awaited<ReturnType<typeof leerPlanes>>[number]>;
  membresiaPorSocio: Map<string, Awaited<ReturnType<typeof leerMembresias>>[number]>;
}

/** La membresía de hoy, solo si la solicitud espera y sigue siendo la que se pidió. */
function vigenteDe(hoy: Hoy, f: FilaDetalle, membresiaId: string) {
  if (!esPendiente(f, hoy.ahora) || f.socioId === null) return null;
  const m = hoy.membresiaPorSocio.get(f.socioId);
  return m?.id === membresiaId ? m : null;
}

function detalleDeCrearPlan(f: FilaDetalle): DetalleSolicitud | null {
  const datos = leerDatosGuardados('crear_plan', f.datos);
  if (datos === null) return null;
  const guardado = planAGuardar(datos.plan, null);
  return {
    clase: 'plan',
    actual: null,
    propuesto: vistaDe({ ...guardado, visitasSemana: guardado.visitasSemana ?? null }),
  };
}

function detalleDeEditarPlan(hoy: Hoy, f: FilaDetalle): DetalleSolicitud | null {
  const datos = leerDatosGuardados('editar_plan', f.datos);
  if (datos === null) return null;
  const plan = hoy.planPorId.get(f.entidadId);
  const guardado = planAGuardar(datos.plan, plan?.duracionMeses ?? null);
  const visitas =
    datos.plan.visitasSemana === undefined ? plan?.visitasSemana : datos.plan.visitasSemana;
  return {
    clase: 'plan',
    actual: plan !== undefined && esPendiente(f, hoy.ahora) ? vistaDe(plan) : null,
    propuesto: vistaDe({ ...guardado, visitasSemana: visitas ?? null }),
  };
}

function detalleDePrecio(hoy: Hoy, f: FilaDetalle): DetalleSolicitud | null {
  const datos = leerDatosGuardados('precio_especial', f.datos);
  if (datos === null) return null;
  const vigente = vigenteDe(hoy, f, datos.membresiaId);
  // Si cambió de plan, el de hoy no es aquel para el que se pidió el precio.
  const otroPlan = datos.planId !== undefined && vigente?.planId !== datos.planId;
  const m = otroPlan ? null : vigente;
  return {
    clase: 'precio',
    nuevo: datos.monto,
    plan: m === null ? null : { nombre: m.plan.nombre, precio: m.plan.precio },
    actual: m === null ? null : m.precioEspecial,
  };
}

function detalleDeCongelar(hoy: Hoy, f: FilaDetalle): DetalleSolicitud | null {
  const datos = leerDatosGuardados('congelar', f.datos);
  if (datos === null) return null;
  const m = vigenteDe(hoy, f, datos.membresiaId);
  return {
    clase: 'congelar',
    desde: datos.desde,
    vencimiento: m === null ? null : dateAFecha(m.vencimiento),
  };
}

function detalleDeReactivar(hoy: Hoy, f: FilaDetalle): DetalleSolicitud | null {
  const datos = leerDatosGuardados('reactivar', f.datos);
  if (datos === null) return null;
  const m = vigenteDe(hoy, f, datos.membresiaId);
  if (m === null) {
    return {
      clase: 'reactivar',
      congeladaDesde: null,
      dias: null,
      vencimientoAntes: null,
      vencimientoDespues: null,
    };
  }
  const congeladaDesde = m.congeladaDesde === null ? null : dateAFecha(m.congeladaDesde);
  const r = calcularReactivacion(
    { vencimiento: dateAFecha(m.vencimiento), congeladaDesde },
    hoyEnChile(hoy.ahora),
  );
  return {
    clase: 'reactivar',
    congeladaDesde,
    dias: r.dias,
    vencimientoAntes: r.vencimientoAntes,
    vencimientoDespues: r.vencimientoDespues,
  };
}

type DetalleDeVencimiento = Extract<DetalleSolicitud, { clase: 'vencimiento' }>;

/** Lo que se pidió, sin datos de hoy: es lo único que queda al resolverse. */
function soloLoPedido(pedido: CambioDeVencimiento): DetalleDeVencimiento {
  const { cambio } = pedido;
  const detalle: DetalleDeVencimiento = {
    clase: 'vencimiento',
    opcion: cambio.tipo,
    desde: null,
    hasta: null,
    vencimientoAntes: null,
    vencimientoDespues: null,
    dejaDeCobrar: null,
    ingresos: null,
  };
  switch (cambio.tipo) {
    case 'meses':
      return { ...detalle, desde: pedido.vencimientoEsperado, hasta: pedido.hasta };
    case 'dias':
      return { ...detalle, desde: cambio.desde, hasta: cambio.hasta };
    case 'congelar':
      return { ...detalle, desde: cambio.desde };
    case 'fecha':
      return { ...detalle, vencimientoDespues: cambio.vencimiento };
  }
}

/** La membresía sobre la que aún se puede aplicar lo pedido, o null. */
function membresiaParaCambiar(hoy: Hoy, f: FilaDetalle, pedido: CambioDeVencimiento) {
  const m = vigenteDe(hoy, f, pedido.membresiaId);
  if (m === null || m.estado === 'congelada') return null;
  return dateAFecha(m.vencimiento) === pedido.vencimientoEsperado ? m : null;
}

/**
 * Mientras espera: cómo quedaría, lo que se dejaría de cobrar (periodos que dejaría de deber, a
 * su precio de hoy; al congelar, todo lo que debe) y si vino en esas fechas.
 */
async function detalleDeVencimiento(
  tx: ClienteTx,
  hoy: Hoy,
  f: FilaDetalle,
): Promise<DetalleSolicitud | null> {
  const pedido = leerCambioDeVencimiento(f.tipo, f.datos);
  if (pedido === null) return null;
  const detalle = soloLoPedido(pedido);
  const m = membresiaParaCambiar(hoy, f, pedido);
  const socio = m === null ? null : await resumenDeSocio(tx, m.socioId);
  if (m === null || socio === null) return detalle;

  const fecha: FechaISO = hoyEnChile(hoy.ahora);
  const debidos = socio.mesesAdeudados;
  const porPeriodo = (socio.precioRenovacion ?? 0) / Math.max(1, debidos);
  const ingresos = (tramo: { desde: FechaISO; hasta: FechaISO }) =>
    ingresosDelTramo(tx, { socioId: m.socioId, ...tramo });
  const antes = { ...detalle, vencimientoAntes: pedido.vencimientoEsperado };
  const { cambio } = pedido;
  if (cambio.tipo === 'congelar') {
    return {
      ...antes,
      dejaDeCobrar: debidos * porPeriodo,
      ingresos: await ingresos({ desde: cambio.desde, hasta: fecha }),
    };
  }
  const prevision = previsionDeAjuste({
    hoy: fecha,
    ajuste: cambio,
    membresia: comoAjustable(m, m.plan),
  });
  if (!prevision.ok) return antes;
  return {
    ...antes,
    vencimientoDespues: prevision.vencimiento,
    dejaDeCobrar: Math.max(0, debidos - prevision.periodos) * porPeriodo,
    ingresos: prevision.tramo === null ? null : await ingresos(prevision.tramo),
  };
}

function detalleDe(hoy: Hoy, f: FilaDetalle): DetalleSolicitud | null {
  switch (f.tipo) {
    case 'crear_plan':
      return detalleDeCrearPlan(f);
    case 'editar_plan':
      return detalleDeEditarPlan(hoy, f);
    case 'precio_especial':
      return detalleDePrecio(hoy, f);
    case 'congelar':
      return detalleDeCongelar(hoy, f);
    case 'reactivar':
      return detalleDeReactivar(hoy, f);
    default:
      return null;
  }
}

export async function detallesDelMomento(
  tx: ClienteTx,
  filas: FilaDetalle[],
  ahora: Date,
): Promise<Map<string, DetalleSolicitud | null>> {
  const planIds = filas.filter((f) => f.tipo === 'editar_plan').map((f) => f.entidadId);
  const conMembresia = filas.filter((f) => esPendiente(f, ahora) && TIPOS_DE_MEMBRESIA.has(f.tipo));
  const socioIds = [
    ...new Set(conMembresia.flatMap((f) => (f.socioId === null ? [] : [f.socioId]))),
  ];
  const planes = await leerPlanes(tx, planIds);
  const membresias = await leerMembresias(tx, socioIds);
  const hoy: Hoy = {
    ahora,
    planPorId: new Map(planes.map((p) => [p.id, p])),
    membresiaPorSocio: new Map(membresias.map((m) => [m.socioId, m])),
  };
  const detalles = new Map(filas.map((f) => [f.id, detalleDe(hoy, f)]));
  // Una por una: cuentan ingresos y deuda, y solo esperan unas pocas a la vez.
  for (const f of filas.filter((fila) => DE_VENCIMIENTO.has(fila.tipo))) {
    detalles.set(f.id, await detalleDeVencimiento(tx, hoy, f));
  }
  return detalles;
}
