import {
  DIAS_CORREO_POR_VENCER,
  diaDe,
  formatearFecha,
  formatearPesos,
  sumarDias,
  sumarMesesConDia,
  type FechaISO,
  type TipoAvisoCorexa,
} from '@corexa/shared';
import { boton, datos, lista, logoDe, nota, paginaCorreo } from '../mensajeria/diseno.js';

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
    .map(({ titulo, lineas }) => {
      const sobran = lineas.length - MAXIMO_LINEAS;
      const resto = sobran > 0 ? [`y ${String(sobran)} más`] : [];
      return { titulo, lineas: [...lineas.slice(0, MAXIMO_LINEAS), ...resto] };
    });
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
