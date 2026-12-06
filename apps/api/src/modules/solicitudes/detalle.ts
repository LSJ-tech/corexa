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

export async function detallesDelMomento(
  tx: ClienteTx,
  filas: FilaDetalle[],
  ahora: Date,
): Promise<Map<string, DetalleSolicitud | null>> {
  const esPendiente = (f: FilaDetalle) =>
    f.estado === 'pendiente' && f.expiraEn.getTime() > ahora.getTime();
  const planIds = filas.filter((f) => f.tipo === 'editar_plan').map((f) => f.entidadId);
  const socioIds = [
    ...new Set(
      filas.flatMap((f) =>
        esPendiente(f) && TIPOS_DE_MEMBRESIA.has(f.tipo) && f.socioId !== null ? [f.socioId] : [],
      ),
    ),
  ];
  const [planes, membresias] = await Promise.all([
    planIds.length === 0
      ? []
      : tx.plan.findMany({
          where: { id: { in: planIds } },
          select: {
            id: true,
            nombre: true,
            precio: true,
            duracionDias: true,
            duracionMeses: true,
            visitasSemana: true,
            activo: true,
          },
        }),
    socioIds.length === 0
      ? []
      : tx.membresia.findMany({
          where: { socioId: { in: socioIds }, estado: { not: 'terminada' } },
          select: {
            id: true,
            socioId: true,
            vencimiento: true,
            congeladaDesde: true,
            precioEspecial: true,
            plan: { select: { nombre: true, precio: true } },
          },
        }),
  ]);
  const planPorId = new Map(planes.map((p) => [p.id, p]));
  const membresiaPorSocio = new Map(membresias.map((m) => [m.socioId, m]));

  const detalles = new Map<string, DetalleSolicitud | null>();
  for (const f of filas) {
    detalles.set(f.id, detalleDe(f));
  }
  return detalles;

  function detalleDe(f: FilaDetalle): DetalleSolicitud | null {
    switch (f.tipo) {
      case 'crear_plan': {
        const datos = leerDatosGuardados('crear_plan', f.datos);
        if (datos === null) return null;
        const guardado = planAGuardar(datos.plan, null);
        return {
          clase: 'plan',
          actual: null,
          propuesto: vistaDe({ ...guardado, visitasSemana: guardado.visitasSemana ?? null }),
        };
      }
      case 'editar_plan': {
        const datos = leerDatosGuardados('editar_plan', f.datos);
        if (datos === null) return null;
        const hoy = planPorId.get(f.entidadId);
        const guardado = planAGuardar(datos.plan, hoy?.duracionMeses ?? null);
        const visitas =
          datos.plan.visitasSemana === undefined ? hoy?.visitasSemana : datos.plan.visitasSemana;
        return {
          clase: 'plan',
          actual: hoy !== undefined && esPendiente(f) ? vistaDe(hoy) : null,
          propuesto: vistaDe({ ...guardado, visitasSemana: visitas ?? null }),
        };
      }
      case 'precio_especial': {
        const datos = leerDatosGuardados('precio_especial', f.datos);
        if (datos === null) return null;
        const m = vigenteDe(f, datos.membresiaId);
        return {
          clase: 'precio',
          nuevo: datos.monto,
          plan: m === null ? null : { nombre: m.plan.nombre, precio: m.plan.precio },
          actual: m === null ? null : m.precioEspecial,
        };
      }
      case 'congelar': {
        const datos = leerDatosGuardados('congelar', f.datos);
        if (datos === null) return null;
        const m = vigenteDe(f, datos.membresiaId);
        return {
          clase: 'congelar',
          desde: datos.desde,
          vencimiento: m === null ? null : dateAFecha(m.vencimiento),
        };
      }
      case 'reactivar': {
        const datos = leerDatosGuardados('reactivar', f.datos);
        if (datos === null) return null;
        const m = vigenteDe(f, datos.membresiaId);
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
          hoyEnChile(ahora),
        );
        return {
          clase: 'reactivar',
          congeladaDesde,
          dias: r.dias,
          vencimientoAntes: r.vencimientoAntes,
          vencimientoDespues: r.vencimientoDespues,
        };
      }
      default:
        return null;
    }
  }

  /** La membresía de hoy, solo si la solicitud espera y sigue siendo la que se pidió. */
  function vigenteDe(f: FilaDetalle, membresiaId: string) {
    if (!esPendiente(f) || f.socioId === null) return null;
    const m = membresiaPorSocio.get(f.socioId);
    return m?.id === membresiaId ? m : null;
  }
}
