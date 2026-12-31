import {
  fechaADate,
  formatearRut,
  hoyEnChile,
  TEXTO_SEXO,
  type MedioPago,
  type Sexo,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { escribirLibro, hojaDeDatos, type Columna, type Valor } from './hojas.js';

/** Libro Excel con todos los socios y pagos del gimnasio del contexto (RLS). */

const ESTADOS: Record<string, string> = {
  al_dia: 'Al día',
  por_vencer: 'Por vencer',
  vencido: 'Vencido',
  moroso: 'Moroso',
  congelado: 'Congelado',
};
export const MEDIOS: Record<MedioPago, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
  link: 'Link de pago',
};
const COLUMNAS_SOCIOS: Columna[] = [
  { titulo: 'RUT' },
  { titulo: 'Nombre' },
  { titulo: 'Apellido' },
  { titulo: 'Teléfono' },
  { titulo: 'Correo' },
  { titulo: 'Fecha de nacimiento', tipo: 'fecha' },
  { titulo: 'Activo' },
  { titulo: 'Plan' },
  { titulo: 'Vencimiento', tipo: 'fecha' },
  { titulo: 'Estado de cobranza' },
  { titulo: 'Acepta WhatsApp' },
  { titulo: 'Acepta correo' },
  { titulo: 'Inscrito el', tipo: 'fecha' },
  { titulo: 'Precio especial', tipo: 'pesos' },
  { titulo: 'Motivo del precio especial' },
  { titulo: 'Sexo' },
  { titulo: 'Fecha de ingreso', tipo: 'fecha' },
];
const COLUMNAS_PAGOS: Columna[] = [
  { titulo: 'RUT' },
  { titulo: 'Nombre' },
  { titulo: 'Apellido' },
  { titulo: 'Fecha de pago', tipo: 'fecha' },
  { titulo: 'Monto', tipo: 'pesos' },
  { titulo: 'Medio' },
  { titulo: 'Referencia' },
  { titulo: 'Vencimiento anterior', tipo: 'fecha' },
  { titulo: 'Vencimiento nuevo', tipo: 'fecha' },
  { titulo: 'Registrado por' },
  { titulo: 'Anulado' },
  { titulo: 'Motivo de anulación' },
  { titulo: 'Anulado el', tipo: 'fecha' },
];
const COLUMNAS_ASISTENCIA: Columna[] = [
  { titulo: 'Fecha', tipo: 'fecha' },
  { titulo: 'Hora' },
  { titulo: 'RUT' },
  { titulo: 'Nombre' },
  { titulo: 'Apellido' },
  { titulo: 'Origen' },
  { titulo: 'Estado' },
  { titulo: 'Alerta' },
  { titulo: 'Plan' },
];

const siNo = (valor: boolean) => (valor ? 'Sí' : 'No');
/** Instante guardado en la base, como fecha de Chile. */
const diaEnChile = (valor: Date | null) => (valor === null ? null : fechaADate(hoyEnChile(valor)));

/** Celda del RUT: en blanco si está pendiente (el provisorio no sale de la base). */
const celdaRut = (rut: string | null): string | null => (rut === null ? null : formatearRut(rut));

interface FilaSocio {
  rut: string | null;
  nombre: string;
  apellido: string;
  telefono: string | null;
  email: string | null;
  fechaNacimiento: Date | null;
  activo: boolean;
  plan: string | null;
  vencimiento: Date | null;
  estado: string | null;
  aceptaWhatsapp: boolean;
  aceptaCorreo: boolean;
  creadoEn: Date;
  precioEspecial: number | null;
  motivoPrecioEspecial: string | null;
  sexo: Sexo | null;
  fechaIngreso: Date | null;
}

async function filasDeSocios(tx: ClienteTx): Promise<Valor[][]> {
  const socios = await tx.$queryRaw<FilaSocio[]>`
    SELECT CASE WHEN s.rut_pendiente THEN NULL ELSE s.rut END AS "rut",
           s.nombre, s.apellido, s.telefono, s.email, s.sexo,
           s.fecha_ingreso AS "fechaIngreso",
           s.fecha_nacimiento AS "fechaNacimiento", s.activo, p.nombre AS "plan", v.vencimiento,
           v.estado_cobranza AS "estado", s.acepta_whatsapp AS "aceptaWhatsapp",
           s.acepta_correo AS "aceptaCorreo", s.creado_en AS "creadoEn",
           m.precio_especial AS "precioEspecial", m.motivo_precio_especial AS "motivoPrecioEspecial"
    FROM socios s
    LEFT JOIN v_estado_socios v ON v.socio_id = s.id
    LEFT JOIN planes p ON p.id = v.plan_id
    LEFT JOIN membresias m ON m.id = v.membresia_id
    WHERE s.eliminado_en IS NULL
    ORDER BY lower(s.apellido), lower(s.nombre), s.id`;
  return socios.map((s) => [
    celdaRut(s.rut),
    s.nombre,
    s.apellido,
    s.telefono,
    s.email,
    s.fechaNacimiento,
    siNo(s.activo),
    s.plan,
    s.vencimiento,
    s.estado === null ? 'Sin plan' : (ESTADOS[s.estado] ?? s.estado),
    siNo(s.aceptaWhatsapp),
    siNo(s.aceptaCorreo),
    diaEnChile(s.creadoEn),
    s.precioEspecial,
    s.motivoPrecioEspecial,
    s.sexo === null ? null : TEXTO_SEXO[s.sexo],
    s.fechaIngreso,
  ]);
}

async function filasDePagos(tx: ClienteTx): Promise<Valor[][]> {
  const pagos = await tx.pago.findMany({
    orderBy: { id: 'asc' },
    include: {
      registradoPor: { select: { nombre: true } },
      membresia: {
        select: {
          socio: { select: { rut: true, rutPendiente: true, nombre: true, apellido: true } },
        },
      },
    },
  });
  return pagos.map((p) => [
    celdaRut(p.membresia.socio.rutPendiente ? null : p.membresia.socio.rut),
    p.membresia.socio.nombre,
    p.membresia.socio.apellido,
    p.fechaPago,
    p.monto,
    MEDIOS[p.medio],
    p.referencia,
    p.vencimientoAnterior,
    p.vencimientoNuevo,
    p.registradoPor?.nombre ?? 'Pago en línea',
    siNo(p.anulado),
    p.motivoAnulacion,
    diaEnChile(p.anuladoEn),
  ]);
}

const ORIGENES: Record<string, string> = {
  tablet: 'Tablet',
  recepcion: 'Recepción',
  cartel: 'Cartel',
};
const ALERTAS: Record<string, string> = {
  con_deuda: 'Con deuda',
  congelado: 'Congelado',
  sin_plan: 'Sin plan',
  inactivo: 'Inactivo',
};

/**
 * Ingresos de un rango de fechas, con la hora de Chile. El plan es el que tenía al entrar; si el
 * ingreso no lo guardó, el de su membresía.
 */
export async function filasDeAsistencia(
  tx: ClienteTx,
  rango: { desde: string; hasta: string },
): Promise<Valor[][]> {
  const filas = await tx.$queryRaw<
    {
      fecha: Date;
      hora: string;
      rut: string | null;
      nombre: string;
      apellido: string;
      origen: string;
      estado: string;
      alerta: string | null;
      plan: string | null;
    }[]
  >`
    SELECT a.fecha, to_char(a.registrado_en AT TIME ZONE 'America/Santiago', 'HH24:MI') AS "hora",
           CASE WHEN s.rut_pendiente THEN NULL ELSE s.rut END AS "rut",
           s.nombre, s.apellido, a.origen, a.estado_cobranza AS "estado", a.alerta,
           p.nombre AS "plan"
    FROM asistencias a JOIN socios s ON s.id = a.socio_id
    LEFT JOIN membresias m ON m.id = a.membresia_id
    LEFT JOIN planes p ON p.id = coalesce(a.plan_id, m.plan_id)
    WHERE a.anulada_en IS NULL
      AND a.fecha BETWEEN ${rango.desde}::date AND ${rango.hasta}::date
    ORDER BY a.registrado_en, a.id`;
  return filas.map((f) => [
    f.fecha,
    f.hora,
    celdaRut(f.rut),
    f.nombre,
    f.apellido,
    ORIGENES[f.origen] ?? f.origen,
    ESTADOS[f.estado] ?? 'Sin plan',
    f.alerta === null ? null : (ALERTAS[f.alerta] ?? f.alerta),
    f.plan,
  ]);
}

export function libroDeAsistencia(filas: Valor[][]): Promise<Buffer> {
  return escribirLibro([
    hojaDeDatos({ nombre: 'Asistencia', columnas: COLUMNAS_ASISTENCIA, filas }),
  ]);
}

export async function datosDeExportacion(tx: ClienteTx) {
  return { socios: await filasDeSocios(tx), pagos: await filasDePagos(tx) };
}

export function libroExcel(datos: Awaited<ReturnType<typeof datosDeExportacion>>): Promise<Buffer> {
  return escribirLibro([
    hojaDeDatos({ nombre: 'Socios', columnas: COLUMNAS_SOCIOS, filas: datos.socios }),
    hojaDeDatos({ nombre: 'Pagos', columnas: COLUMNAS_PAGOS, filas: datos.pagos }),
  ]);
}
