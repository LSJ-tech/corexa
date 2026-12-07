import { dateAFecha, hoyEnChile, type DetalleSolicitud, type VistaPlan } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { planAGuardar } from '../planes/servicio.js';
import { calcularReactivacion } from '../socios/acciones-membresia.js';
import { leerDatosGuardados } from './acciones.js';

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

const TIPOS_DE_MEMBRESIA = new Set(['precio_especial', 'congelar', 'reactivar']);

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
      vencimiento: true,
      congeladaDesde: true,
      precioEspecial: true,
      planId: true,
      plan: { select: { nombre: true, precio: true } },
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
  const [planes, membresias] = await Promise.all([
    leerPlanes(tx, planIds),
    leerMembresias(tx, socioIds),
  ]);
  const hoy: Hoy = {
    ahora,
    planPorId: new Map(planes.map((p) => [p.id, p])),
    membresiaPorSocio: new Map(membresias.map((m) => [m.socioId, m])),
  };
  return new Map(filas.map((f) => [f.id, detalleDe(hoy, f)]));
}
