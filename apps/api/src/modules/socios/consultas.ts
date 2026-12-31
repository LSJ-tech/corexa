import {
  dateAFecha,
  hoyEnChile,
  lunesDe,
  normalizarRut,
  ultimoNacimientoMayor,
  type FiltrosSocios,
  type SocioResumen,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { deudaDeFila } from '../pagos/deuda.js';

export const SOCIOS_POR_PAGINA = 50;

/** El RUT provisorio no sale de la base: mientras está pendiente se entrega nulo. */
interface FilaSocio {
  id: string;
  rut: string | null;
  rutPendiente: boolean;
  nombre: string;
  apellido: string;
  telefono: string | null;
  email: string | null;
  activo: boolean;
  planId: string | null;
  planNombre: string | null;
  planPrecio: number | null;
  precioEspecial: number | null;
  duracionDias: number | null;
  duracionMeses: number | null;
  diaPago: number | null;
  vencimiento: Date | null;
  diasParaVencer: number | null;
  estadoMembresia: SocioResumen['estadoMembresia'];
  estadoCobranza: SocioResumen['estadoCobranza'];
  /** Solo los pide la lista. */
  visitasSemana?: number;
  maximoVisitas?: number | null;
}

/** Lo que debe el socio, si tiene una membresía con plan. */
function deudaDeSocio(fila: FilaSocio) {
  if (fila.vencimiento === null || fila.planPrecio === null || fila.duracionDias === null) {
    return null;
  }
  return deudaDeFila({
    vencimiento: fila.vencimiento,
    diaPago: fila.diaPago,
    duracionDias: fila.duracionDias,
    duracionMeses: fila.duracionMeses,
    precioPlan: fila.planPrecio,
    precioEspecial: fila.precioEspecial,
    estado: fila.estadoCobranza,
  });
}

function aResumen(fila: FilaSocio): SocioResumen {
  const deuda = deudaDeSocio(fila);
  return {
    id: fila.id,
    rut: fila.rut,
    rutPendiente: fila.rutPendiente,
    nombre: fila.nombre,
    apellido: fila.apellido,
    telefono: fila.telefono,
    email: fila.email,
    activo: fila.activo,
    plan:
      fila.planId !== null && fila.planNombre !== null && fila.planPrecio !== null
        ? { id: fila.planId, nombre: fila.planNombre, precio: fila.planPrecio }
        : null,
    // Lo que cuesta ponerse al día: todos los meses atrasados, o la renovación si no debe.
    precioRenovacion: deuda?.total ?? null,
    mesesAdeudados: deuda?.periodos ?? 0,
    vencimiento: fila.vencimiento === null ? null : dateAFecha(fila.vencimiento),
    diasParaVencer: fila.diasParaVencer,
    estadoMembresia: fila.estadoMembresia,
    estadoCobranza: fila.estadoCobranza,
    ...(fila.visitasSemana === undefined
      ? {}
      : { visitasSemana: fila.visitasSemana, maximoVisitas: fila.maximoVisitas ?? null }),
  };
}

/** Escapa los comodines de LIKE para que la búsqueda sea literal. */
function patronLiteral(texto: string): string {
  const escapado = texto.replaceAll(/[\\%_]/g, String.raw`\$&`);
  return `%${escapado}%`;
}

/**
 * Criterios de búsqueda a partir de lo que escribió la persona: nombre o apellido sin distinguir
 * mayúsculas, tildes ni eñes, RUT con o sin puntos y guion, o parte del teléfono.
 */
function criterios(q: string | undefined) {
  const texto = q?.trim() ?? '';
  if (texto === '') return { nombre: null, rut: null, rutExacto: null, telefono: null };
  const compacto = texto.replaceAll(/[.\s-]/g, '').toUpperCase();
  const digitos = texto.replaceAll(/\D/g, '');
  // Separa cada tilde de su letra y la quita: lo mismo que hace la consulta con lo guardado.
  const sinTildes = texto.normalize('NFD').replaceAll(/[\u0300-\u036F]/g, '');
  return {
    nombre: patronLiteral(sinTildes.toLowerCase()),
    rutExacto: normalizarRut(texto),
    rut: compacto.length >= 3 ? patronLiteral(compacto) : null,
    telefono: digitos.length >= 4 ? patronLiteral(digitos) : null,
  };
}

/**
 * Lista de socios con su estado de cobranza (vista v_estado_socios). Corre dentro de
 * la transacción con contexto: RLS deja ver solo los socios del gimnasio.
 */
export async function listarSocios(tx: ClienteTx, filtros: FiltrosSocios) {
  const busqueda = criterios(filtros.q);
  const activo = filtros.activo === 'todos' ? null : filtros.activo === 'si';
  const estado = filtros.estado ?? null;
  const planId = filtros.planId ?? null;
  const soloSinRut = filtros.rutPendiente === 'si';
  const soloConCobro = filtros.cobroAutomatico === 'si';
  const edad = filtros.edad ?? null;
  const hoy = hoyEnChile();
  /** Quien nació después de este día es menor de edad. */
  const limiteMayor = ultimoNacimientoMayor(hoy);
  const lunes = lunesDe(hoy);
  const desplazamiento = (filtros.pagina - 1) * SOCIOS_POR_PAGINA;

  const condiciones = tx.$queryRaw<FilaSocio[]>`
    SELECT s.id::text AS "id", CASE WHEN s.rut_pendiente THEN NULL ELSE s.rut END AS "rut",
           s.rut_pendiente AS "rutPendiente", s.nombre, s.apellido, s.telefono, s.email, s.activo,
           v.plan_id::text AS "planId", p.nombre AS "planNombre", p.precio AS "planPrecio", m.precio_especial AS "precioEspecial",
           p.duracion_dias::int AS "duracionDias", p.duracion_meses::int AS "duracionMeses",
           m.dia_pago::int AS "diaPago", v.vencimiento,
           v.dias_para_vencer AS "diasParaVencer", v.estado_membresia::text AS "estadoMembresia",
           v.estado_cobranza AS "estadoCobranza", count(*) OVER () AS "total",
           p.visitas_semana::int AS "maximoVisitas",
           (SELECT count(DISTINCT a.fecha)::int FROM asistencias a
             WHERE a.socio_id = s.id AND a.anulada_en IS NULL
               AND a.fecha BETWEEN ${lunes}::date AND ${hoy}::date) AS "visitasSemana"
    FROM v_estado_socios v
    JOIN socios s ON s.id = v.socio_id
    LEFT JOIN planes p ON p.id = v.plan_id
    LEFT JOIN membresias m ON m.id = v.membresia_id
    WHERE s.eliminado_en IS NULL
      AND (${activo}::boolean IS NULL OR s.activo = ${activo}::boolean)
      AND (${planId}::uuid IS NULL OR v.plan_id = ${planId}::uuid)
      AND (NOT ${soloSinRut}::boolean OR s.rut_pendiente)
      AND (${edad}::text IS NULL
           OR (${edad}::text = 'menor' AND s.fecha_nacimiento > ${limiteMayor}::date)
           OR (${edad}::text = 'mayor' AND s.fecha_nacimiento <= ${limiteMayor}::date)
           OR (${edad}::text = 'sin_fecha' AND s.fecha_nacimiento IS NULL))
      AND (NOT ${soloConCobro}::boolean OR EXISTS (
            SELECT 1 FROM suscripciones_cobro sc
             WHERE sc.membresia_id = m.id AND sc.estado IN ('activa', 'pausada')))
      AND (${estado}::text IS NULL
           OR (${estado}::text = 'sin_membresia' AND v.estado_cobranza IS NULL)
           OR v.estado_cobranza = ${estado}::text)
      AND (${busqueda.nombre}::text IS NULL
           -- "nombre apellido nombre" sirve para los dos órdenes en que se puede escribir.
           OR lower(regexp_replace(
                normalize(s.nombre || ' ' || s.apellido || ' ' || s.nombre, NFD),
                '[\\u0300-\\u036F]', '', 'g')) LIKE ${busqueda.nombre}::text ESCAPE '\\'
           OR (NOT s.rut_pendiente AND s.rut = ${busqueda.rutExacto}::text)
           OR (NOT s.rut_pendiente AND ${busqueda.rut}::text IS NOT NULL
               AND replace(s.rut, '-', '') LIKE ${busqueda.rut}::text ESCAPE '\\')
           OR (${busqueda.telefono}::text IS NOT NULL AND s.telefono LIKE ${busqueda.telefono}::text ESCAPE '\\'))
    ORDER BY lower(s.apellido), lower(s.nombre), s.id
    LIMIT ${SOCIOS_POR_PAGINA} OFFSET ${desplazamiento}`;

  const filas = (await condiciones) as (FilaSocio & { total: bigint })[];
  // La lista solo ofrece el filtro "Con cobro automático" si hay alguien a quien mostrar.
  const conCobro = await tx.suscripcionCobro.findFirst({
    where: { estado: { in: ['activa', 'pausada'] } },
    select: { id: true },
  });
  return {
    socios: filas.map(aResumen),
    total: Number(filas[0]?.total ?? 0),
    pagina: filtros.pagina,
    porPagina: SOCIOS_POR_PAGINA,
    hayConCobroAutomatico: conCobro !== null,
  };
}

/** Estado de cobranza de un socio (o null si no está o no tiene membresía vigente). */
export async function resumenDeSocio(tx: ClienteTx, socioId: string): Promise<SocioResumen | null> {
  const filas = await tx.$queryRaw<FilaSocio[]>`
    SELECT s.id::text AS "id", CASE WHEN s.rut_pendiente THEN NULL ELSE s.rut END AS "rut",
           s.rut_pendiente AS "rutPendiente", s.nombre, s.apellido, s.telefono, s.email, s.activo,
           v.plan_id::text AS "planId", p.nombre AS "planNombre", p.precio AS "planPrecio", m.precio_especial AS "precioEspecial",
           p.duracion_dias::int AS "duracionDias", p.duracion_meses::int AS "duracionMeses",
           m.dia_pago::int AS "diaPago", v.vencimiento,
           v.dias_para_vencer AS "diasParaVencer", v.estado_membresia::text AS "estadoMembresia",
           v.estado_cobranza AS "estadoCobranza"
    FROM v_estado_socios v
    JOIN socios s ON s.id = v.socio_id
    LEFT JOIN planes p ON p.id = v.plan_id
    LEFT JOIN membresias m ON m.id = v.membresia_id
    WHERE s.id = ${socioId}::uuid AND s.eliminado_en IS NULL`;
  const fila = filas[0];
  return fila === undefined ? null : aResumen(fila);
}

/** Socios activos por estado de cobranza, para el dashboard. */
export async function contarPorEstado(tx: ClienteTx) {
  const filas = await tx.$queryRaw<{ estado: string | null; cantidad: bigint }[]>`
    SELECT estado_cobranza AS "estado", count(*) AS "cantidad"
    FROM v_estado_socios
    WHERE socio_activo
    GROUP BY estado_cobranza`;
  const porEstado = {
    al_dia: 0,
    por_vencer: 0,
    vencido: 0,
    moroso: 0,
    congelado: 0,
    sin_membresia: 0,
  };
  let total = 0;
  for (const fila of filas) {
    const clave = (fila.estado ?? 'sin_membresia') as keyof typeof porEstado;
    porEstado[clave] = Number(fila.cantidad);
    total += Number(fila.cantidad);
  }
  const sociosInactivos = await tx.socio.count({ where: { activo: false, eliminadoEn: null } });
  return { sociosActivos: total, sociosInactivos, porEstado };
}
