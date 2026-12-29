import {
  calcularEstadoCobranza,
  dateAFecha,
  DIAS_CONTACTADOS,
  DIAS_OCULTO_TRAS_CONTACTO,
  DIAS_RESCATE,
  diferenciaEnDias,
  esCelular,
  fechaADate,
  grupoDeRescate,
  hoyEnChile,
  permisoValeParaRescate,
  sumarDias,
  type ContactadoRescate,
  type FechaISO,
  type ListaRescate,
  type SocioRescate,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';

/** Lista de rescate (diseño 2026-12-25). RLS limita todo al gimnasio del contexto. */

type ReglasDeCobranza = { diasAviso: number; diasGracia: number };

/** Lanza 403 si el gimnasio no tiene la función encendida. */
export async function exigirListaRescate(
  tx: ClienteTx,
  gimnasioId: string,
): Promise<ReglasDeCobranza> {
  const gimnasio = await tx.gimnasio.findUnique({
    where: { id: gimnasioId },
    select: { listaRescate: true, diasAviso: true, diasGracia: true },
  });
  if (gimnasio?.listaRescate !== true) {
    throw prohibido('La lista de rescate no está activada en tu gimnasio.');
  }
  return { diasAviso: gimnasio.diasAviso, diasGracia: gimnasio.diasGracia };
}

/** Si alguien marcó ingreso en los últimos días: sin eso, todos parecerían ausentes. */
async function hayIngresosRecientes(tx: ClienteTx, hoy: FechaISO): Promise<boolean> {
  const alguno = await tx.asistencia.findFirst({
    where: { anuladaEn: null, fecha: { gte: fechaADate(sumarDias(hoy, 1 - DIAS_RESCATE)) } },
    select: { id: true },
  });
  return alguno !== null;
}

interface FilaConPlan {
  socioId: string;
  nombre: string;
  apellido: string;
  telefono: string | null;
  aceptaWhatsapp: boolean;
  aceptaWhatsappEn: Date | null;
  plan: string;
  vencimiento: Date;
  haMarcado: boolean;
  /** Lo más reciente entre su último ingreso, el inicio y la reactivación de la membresía. */
  desde: Date;
}

/** Socios activos con membresía activa que no son morosos, por apellido y nombre. */
async function conPlanSinMora(tx: ClienteTx, hoy: FechaISO, reglas: ReglasDeCobranza) {
  const filas = await tx.$queryRaw<FilaConPlan[]>`
    WITH ultimas AS (
      SELECT socio_id, max(fecha) AS ultima FROM asistencias
      WHERE anulada_en IS NULL GROUP BY socio_id
    )
    SELECT s.id::text AS "socioId", s.nombre, s.apellido, s.telefono,
           s.acepta_whatsapp AS "aceptaWhatsapp", s.acepta_whatsapp_en AS "aceptaWhatsappEn",
           p.nombre AS "plan", m.vencimiento,
           u.ultima IS NOT NULL AS "haMarcado",
           greatest(u.ultima, m.inicio, m.reactivada_el) AS "desde"
    FROM socios s
    JOIN membresias m ON m.socio_id = s.id AND m.estado = 'activa'
    JOIN planes p ON p.id = m.plan_id
    LEFT JOIN ultimas u ON u.socio_id = s.id
    WHERE s.activo
    ORDER BY lower(s.apellido), lower(s.nombre), s.id`;
  // La misma regla que el resto del sistema, con la fecha que se consulta.
  return filas.filter(
    (f) =>
      calcularEstadoCobranza({
        ...reglas,
        vencimiento: dateAFecha(f.vencimiento),
        hoy,
        estadoMembresia: 'activa',
      }) !== 'moroso',
  );
}

function aSocioRescate(fila: FilaConPlan, dias: number): SocioRescate {
  const acepto = fila.aceptaWhatsapp && fila.telefono !== null && esCelular(fila.telefono);
  const vale = permisoValeParaRescate(fila.aceptaWhatsappEn);
  return {
    socioId: fila.socioId,
    nombre: fila.nombre,
    apellido: fila.apellido,
    plan: fila.plan,
    dias,
    grupo: grupoDeRescate(dias),
    telefono: acepto && vale ? fila.telefono : null,
    permisoAntiguo: acepto && !vale,
  };
}

/**
 * El último contacto vigente de cada socio en el plazo de "Contactados", del más nuevo al más
 * antiguo, con el día de su primer ingreso posterior. Con `socioId`, solo el de ese socio.
 */
export async function contactosRecientes(
  tx: ClienteTx,
  hoy: FechaISO,
  socioId: string | null = null,
): Promise<ContactadoRescate[]> {
  const filas = await tx.$queryRaw<
    {
      id: string;
      socioId: string;
      nombre: string;
      apellido: string;
      contactadoPor: string;
      creadoEn: Date;
      volvioEl: Date | null;
    }[]
  >`
    WITH ultimos AS (
      SELECT DISTINCT ON (socio_id) id, socio_id, usuario_id, creado_en
      FROM contactos_rescate
      WHERE anulado_en IS NULL
        AND (${socioId}::uuid IS NULL OR socio_id = ${socioId}::uuid)
        AND (creado_en AT TIME ZONE 'America/Santiago')::date
            > ${sumarDias(hoy, -DIAS_CONTACTADOS)}::date
      ORDER BY socio_id, creado_en DESC, id DESC
    )
    SELECT c.id::text AS "id", s.id::text AS "socioId", s.nombre, s.apellido,
           u.nombre AS "contactadoPor", c.creado_en AS "creadoEn", v.fecha AS "volvioEl"
    FROM ultimos c
    JOIN socios s ON s.id = c.socio_id
    JOIN usuarios u ON u.id = c.usuario_id
    LEFT JOIN LATERAL (
      SELECT a.fecha FROM asistencias a
      WHERE a.socio_id = c.socio_id AND a.anulada_en IS NULL AND a.registrado_en > c.creado_en
      ORDER BY a.registrado_en
      LIMIT 1
    ) v ON true
    ORDER BY c.creado_en DESC, c.id DESC`;
  return filas.map(({ creadoEn, volvioEl, ...f }) => ({
    ...f,
    contactadoEn: creadoEn.toISOString(),
    volvioEl: volvioEl === null ? null : dateAFecha(volvioEl),
    sePuedeDeshacer: hoyEnChile(creadoEn) === hoy,
  }));
}

/** Si el contacto todavía saca al socio de "por contactar". */
export function sigueOculto(contacto: ContactadoRescate, hoy: FechaISO): boolean {
  const dias = diferenciaEnDias(hoy, hoyEnChile(new Date(contacto.contactadoEn)));
  return dias < DIAS_OCULTO_TRAS_CONTACTO;
}

export async function listaDeRescate(
  tx: ClienteTx,
  reglas: ReglasDeCobranza,
  ahora: Date,
): Promise<ListaRescate> {
  const hoy = hoyEnChile(ahora);
  const confiable = await hayIngresosRecientes(tx, hoy);
  const socios = await conPlanSinMora(tx, hoy, reglas);
  const contactados = await contactosRecientes(tx, hoy);

  const ocultos = new Set(contactados.filter((c) => sigueOculto(c, hoy)).map((c) => c.socioId));
  const porContactar = socios
    .filter((f) => f.haMarcado && !ocultos.has(f.socioId))
    .map((f) => aSocioRescate(f, diferenciaEnDias(hoy, dateAFecha(f.desde))))
    .filter((s) => s.dias >= DIAS_RESCATE)
    // El orden es estable: con los mismos días se mantiene el de apellido y nombre.
    .sort((a, b) => a.dias - b.dias);

  return {
    confiable,
    sinMarcar: socios.filter((f) => !f.haMarcado).length,
    porContactar: confiable ? porContactar : [],
    contactados,
  };
}
