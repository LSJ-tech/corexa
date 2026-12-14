import {
  dateAFecha,
  formatearFecha,
  formatearRut,
  hoyEnChile,
  TEXTO_SEXO,
  type Sexo,
} from '@corexa/shared';
import writeXlsxFile from 'write-excel-file/node';
import type { ClienteTx } from '../../lib/db/index.js';

/**
 * Libro Excel con todos los socios y pagos del gimnasio del contexto (RLS). El texto se
 * escribe siempre como texto: un nombre que empiece con "=" no se convierte en fórmula.
 */

type Valor = string | number | null;

const ESTADOS: Record<string, string> = {
  al_dia: 'Al día',
  por_vencer: 'Por vencer',
  vencido: 'Vencido',
  moroso: 'Moroso',
  congelado: 'Congelado',
};
const MEDIOS: Record<string, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
  link: 'Link de pago',
};
const COLUMNAS_SOCIOS = [
  'RUT',
  'Nombre',
  'Apellido',
  'Teléfono',
  'Correo',
  'Fecha de nacimiento',
  'Activo',
  'Plan',
  'Vencimiento',
  'Estado de cobranza',
  'Acepta WhatsApp',
  'Acepta correo',
  'Inscrito el',
  'Precio especial',
  'Motivo del precio especial',
  'Sexo',
  'Fecha de ingreso',
];
const COLUMNAS_PAGOS = [
  'RUT',
  'Nombre',
  'Apellido',
  'Fecha de pago',
  'Monto',
  'Medio',
  'Referencia',
  'Vencimiento anterior',
  'Vencimiento nuevo',
  'Registrado por',
  'Anulado',
  'Motivo de anulación',
  'Anulado el',
];

const siNo = (valor: boolean) => (valor ? 'Sí' : 'No');
const fecha = (valor: Date | null) => (valor === null ? null : formatearFecha(dateAFecha(valor)));
/** Instante guardado en la base, como fecha de Chile. */
const diaEnChile = (valor: Date | null) =>
  valor === null ? null : formatearFecha(hoyEnChile(valor));

function celda(value: Valor) {
  if (value === null) return null;
  return typeof value === 'number' ? { value, type: Number } : { value, type: String };
}

export function hoja(sheet: string, encabezados: string[], filas: Valor[][]) {
  return {
    sheet,
    data: [
      encabezados.map((value) => ({ value, fontWeight: 'bold' as const })),
      ...filas.map((fila) => fila.map(celda)),
    ],
    columns: encabezados.map(() => ({ width: 20 })),
  };
}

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
    fecha(s.fechaNacimiento),
    siNo(s.activo),
    s.plan,
    fecha(s.vencimiento),
    s.estado === null ? 'Sin plan' : (ESTADOS[s.estado] ?? s.estado),
    siNo(s.aceptaWhatsapp),
    siNo(s.aceptaCorreo),
    diaEnChile(s.creadoEn),
    s.precioEspecial,
    s.motivoPrecioEspecial,
    s.sexo === null ? null : TEXTO_SEXO[s.sexo],
    fecha(s.fechaIngreso),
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
    fecha(p.fechaPago),
    p.monto,
    MEDIOS[p.medio] ?? p.medio,
    p.referencia,
    fecha(p.vencimientoAnterior),
    fecha(p.vencimientoNuevo),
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

/** Ingresos de un rango de fechas, con la hora de Chile. */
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
    }[]
  >`
    SELECT a.fecha, to_char(a.registrado_en AT TIME ZONE 'America/Santiago', 'HH24:MI') AS "hora",
           CASE WHEN s.rut_pendiente THEN NULL ELSE s.rut END AS "rut",
           s.nombre, s.apellido, a.origen, a.estado_cobranza AS "estado", a.alerta
    FROM asistencias a JOIN socios s ON s.id = a.socio_id
    WHERE a.anulada_en IS NULL
      AND a.fecha BETWEEN ${rango.desde}::date AND ${rango.hasta}::date
    ORDER BY a.registrado_en, a.id`;
  return filas.map((f) => [
    fecha(f.fecha),
    f.hora,
    celdaRut(f.rut),
    f.nombre,
    f.apellido,
    ORIGENES[f.origen] ?? f.origen,
    ESTADOS[f.estado] ?? 'Sin plan',
    f.alerta === null ? null : (ALERTAS[f.alerta] ?? f.alerta),
  ]);
}

export function libroDeAsistencia(filas: Valor[][]): Promise<Buffer> {
  const columnas = ['Fecha', 'Hora', 'RUT', 'Nombre', 'Apellido', 'Origen', 'Estado', 'Alerta'];
  return writeXlsxFile([hoja('Asistencia', columnas, filas)]).toBuffer();
}

export async function datosDeExportacion(tx: ClienteTx) {
  return { socios: await filasDeSocios(tx), pagos: await filasDePagos(tx) };
}

export function libroExcel(datos: Awaited<ReturnType<typeof datosDeExportacion>>): Promise<Buffer> {
  return writeXlsxFile([
    hoja('Socios', COLUMNAS_SOCIOS, datos.socios),
    hoja('Pagos', COLUMNAS_PAGOS, datos.pagos),
  ]).toBuffer();
}
