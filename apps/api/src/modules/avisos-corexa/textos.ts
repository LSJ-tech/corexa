import {
  DIAS_CORREO_POR_VENCER,
  diaDe,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  sumarDias,
  sumarMesesConDia,
  ZONA_HORARIA_CHILE,
  type FechaISO,
  type TipoAvisoCorexa,
} from '@corexa/shared';
import { boton, datos, lista, logoDe, nota, paginaCorreo, parrafo } from '../mensajeria/diseno.js';

/** Los correos de los avisos de COREXA (diseño 2026-12-24). Ninguno lleva datos de socios. */
export interface Correo {
  asunto: string;
  texto: string;
  html: string;
}

const CIERRE =
  'Si ya pagaste, no tienes que hacer nada. COREXA nunca te pide contraseñas ni datos de tu ' +
  'tarjeta por correo.';
const MAXIMO_LINEAS = 20;
const MAXIMO_LINEAS_ERRORES = 10;
const COMO_BUSCAR = 'Búscala por ese número en los registros de la API, en Render.';
const SIN_TAREA = 'Mientras tanto no salen recordatorios ni avisos.';
const horaEnChile = new Intl.DateTimeFormat('es-CL', {
  timeZone: ZONA_HORARIA_CHILE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

interface DatosAviso {
  tipo: TipoAvisoCorexa;
  /** El vencimiento o el fin de la prueba. */
  fecha: FechaISO;
  hoy: FechaISO;
  nombre: string;
  gimnasio: string;
  plan: string;
  monto: number;
  cubreHasta: FechaISO;
}

/** Las primeras `maximo` líneas y, si sobran, cuántas quedaron fuera. */
function recortar(lineas: readonly string[], maximo: number): string[] {
  const sobran = lineas.length - maximo;
  const resto = sobran > 0 ? [`y ${String(sobran)} más`] : [];
  return [...lineas.slice(0, maximo), ...resto];
}

/** El asunto y la primera frase, según el aviso y si la fecha ya llegó o pasó. */
function redaccion({ tipo, fecha, hoy, gimnasio }: DatosAviso) {
  const dia = formatearFecha(fecha);
  if (tipo === 'prueba') {
    const cuando = fecha === hoy ? 'hoy' : `el ${dia}`;
    return {
      asunto: `Tu prueba de COREXA termina ${cuando}`,
      frase: `la prueba gratis de COREXA de ${gimnasio} termina ${cuando}. Para seguir usándolo, paga tu primera mensualidad.`,
    };
  }
  let cuando = `vence el ${dia}`;
  if (fecha === hoy) cuando = 'vence hoy';
  if (fecha < hoy) cuando = `venció el ${dia}`;
  return {
    asunto: `Tu mensualidad de COREXA ${cuando}`,
    frase: `la mensualidad de COREXA de ${gimnasio} ${cuando}.`,
  };
}

export function correoDeAviso(d: DatosAviso, appUrl: string): Correo {
  const { asunto, frase } = redaccion(d);
  const saludo = `Hola ${d.nombre}, ${frase}`;
  const filas: [string, string][] = [
    ['Plan', d.plan],
    [d.fecha < d.hoy ? 'Si pagas hoy' : 'Monto', formatearPesos(d.monto)],
    ['Cubre hasta', formatearFecha(d.cubreHasta)],
  ];
  const enlace = `${appUrl}/suscripcion`;
  return {
    asunto,
    texto: [
      saludo,
      '',
      ...filas.map(([rotulo, valor]) => `${rotulo}: ${valor}`),
      '',
      `Ir a Mi suscripción: ${enlace}`,
      '',
      CIERRE,
    ].join('\n'),
    html: paginaCorreo(
      { gimnasio: null, logoUrl: logoDe(appUrl), titular: asunto, bajada: saludo },
      [datos(filas), boton('Ir a Mi suscripción', enlace), nota(CIERRE)],
    ),
  };
}

export function correoDeResumen(d: { espera: string[]; fallas: string[] }, appUrl: string): Correo {
  const total = d.espera.length + d.fallas.length;
  const cuantas = total === 1 ? '1 cosa' : `${String(total)} cosas`;
  const secciones = [
    { titulo: 'Espera tu respuesta', lineas: d.espera },
    { titulo: 'Falló desde el último resumen', lineas: d.fallas },
  ]
    .filter(({ lineas }) => lineas.length > 0)
    .map(({ titulo, lineas }) => ({ titulo, lineas: recortar(lineas, MAXIMO_LINEAS) }));
  const enlace = `${appUrl}/gimnasios`;
  return {
    asunto: `COREXA: ${cuantas} que revisar`,
    texto: [
      ...secciones.flatMap(({ titulo, lineas }) => [titulo, ...lineas, '']),
      `Entrar a COREXA: ${enlace}`,
    ].join('\n'),
    html: paginaCorreo(
      {
        gimnasio: null,
        logoUrl: logoDe(appUrl),
        titular: 'Resumen de la mañana',
        bajada: `${cuantas} que revisar`,
      },
      [
        ...secciones.map(({ titulo, lineas }) => lista(titulo, lineas)),
        boton('Entrar a COREXA', enlace),
      ],
    ),
  };
}

interface FallaApi {
  metodo: string;
  ruta: string;
  tipo: string;
  veces: number;
}

const vecesEnTexto = (veces: number) => (veces === 1 ? '1 vez' : `${String(veces)} veces`);

/** El asunto y las líneas de los errores que se juntaron durante una hora. */
function erroresDeLaHora(fallas: readonly FallaApi[]) {
  const total = fallas.reduce((suma, { veces }) => suma + veces, 0);
  const cuantos = total === 1 ? '1 error' : `${String(total)} errores`;
  const lineas = fallas
    .toSorted((a, b) => b.veces - a.veces)
    .map((f) => `${f.metodo} ${f.ruta} · ${f.tipo} · ${vecesEnTexto(f.veces)}`);
  return {
    asunto: `COREXA: ${cuantos} más en la última hora`,
    lineas: recortar(lineas, MAXIMO_LINEAS_ERRORES),
  };
}

/** Sin botón ni logo: las alertas no llevan enlaces. */
function correoDeAlerta(asunto: string, [bajada = '', ...resto]: string[], texto: string): Correo {
  return {
    asunto,
    texto,
    html: paginaCorreo({ gimnasio: null, titular: asunto, bajada }, resto.map(parrafo)),
  };
}

export function correoDeErrores(d: {
  fallas: FallaApi[];
  solicitud: string;
  primero: boolean;
}): Correo {
  const { asunto, lineas } = d.primero
    ? {
        asunto: 'COREXA está dando errores',
        lineas: d.fallas.flatMap((f) => [`${f.metodo} ${f.ruta}`, f.tipo]),
      }
    : erroresDeLaHora(d.fallas);
  const completas = [...lineas, `Solicitud ${d.solicitud}`, COMO_BUSCAR];
  return correoDeAlerta(asunto, completas, completas.join('\n'));
}

export function correoDeTareaDetenida(ultima: Date | null): Correo {
  const desde =
    ultima === null
      ? 'No hay registro de que haya terminado alguna vez.'
      : `No termina desde el ${formatearFecha(hoyEnChile(ultima))} a las ${horaEnChile.format(ultima)}.`;
  return correoDeAlerta(
    'La tarea diaria de COREXA no está corriendo',
    [desde, SIN_TAREA],
    `${desde} ${SIN_TAREA}`,
  );
}

/** Un aviso de vencimiento y un resumen con datos inventados, para probar el correo. */
export function correosDeMuestra(hoy: FechaISO, appUrl: string): Correo[] {
  const fecha = sumarDias(hoy, DIAS_CORREO_POR_VENCER);
  const aviso = correoDeAviso(
    {
      tipo: 'por_vencer',
      fecha,
      hoy,
      nombre: 'Ana',
      gimnasio: 'Gimnasio Ejemplo',
      plan: 'Básico',
      monto: 39_990,
      cubreHasta: sumarMesesConDia(fecha, 1, diaDe(fecha)),
    },
    appUrl,
  );
  const resumen = correoDeResumen(
    {
      espera: ['Gimnasio Ejemplo avisó que transfirió $39.990.'],
      fallas: ['El aviso de vencimiento a Gimnasio Ejemplo no salió.'],
    },
    appUrl,
  );
  return [aviso, resumen].map((correo) => ({ ...correo, asunto: `[Muestra] ${correo.asunto}` }));
}
