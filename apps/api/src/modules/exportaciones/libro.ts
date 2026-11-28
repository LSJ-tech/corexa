import { dateAFecha, formatearFecha, formatearRut, hoyEnChile } from '@corexa/shared';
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

function hoja(sheet: string, encabezados: string[], filas: Valor[][]) {
  return {
    sheet,
    data: [
      encabezados.map((value) => ({ value, fontWeight: 'bold' as const })),
      ...filas.map((fila) => fila.map(celda)),
    ],
    columns: encabezados.map(() => ({ width: 20 })),
  };
}

interface FilaSocio {
  rut: string;
  nombre: string;
  apellido: string;
  telefono: string;
  email: string | null;
  fechaNacimiento: Date | null;
  activo: boolean;
  plan: string | null;
  vencimiento: Date | null;
  estado: string | null;
  aceptaWhatsapp: boolean;
  aceptaCorreo: boolean;
  creadoEn: Date;
}

async function filasDeSocios(tx: ClienteTx): Promise<Valor[][]> {
  const socios = await tx.$queryRaw<FilaSocio[]>`
    SELECT s.rut, s.nombre, s.apellido, s.telefono, s.email,
           s.fecha_nacimiento AS "fechaNacimiento", s.activo, p.nombre AS "plan", v.vencimiento,
           v.estado_cobranza AS "estado", s.acepta_whatsapp AS "aceptaWhatsapp",
           s.acepta_correo AS "aceptaCorreo", s.creado_en AS "creadoEn"
    FROM socios s
    LEFT JOIN v_estado_socios v ON v.socio_id = s.id
    LEFT JOIN planes p ON p.id = v.plan_id
    ORDER BY lower(s.apellido), lower(s.nombre), s.id`;
  return socios.map((s) => [
    formatearRut(s.rut),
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
  ]);
}

async function filasDePagos(tx: ClienteTx): Promise<Valor[][]> {
  const pagos = await tx.pago.findMany({
    orderBy: { id: 'asc' },
    include: {
      registradoPor: { select: { nombre: true } },
      membresia: { select: { socio: { select: { rut: true, nombre: true, apellido: true } } } },
    },
  });
  return pagos.map((p) => [
    formatearRut(p.membresia.socio.rut),
    p.membresia.socio.nombre,
    p.membresia.socio.apellido,
    fecha(p.fechaPago),
    p.monto,
    MEDIOS[p.medio] ?? p.medio,
    p.referencia,
    fecha(p.vencimientoAnterior),
    fecha(p.vencimientoNuevo),
    p.registradoPor.nombre,
    siNo(p.anulado),
    p.motivoAnulacion,
    diaEnChile(p.anuladoEn),
  ]);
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
