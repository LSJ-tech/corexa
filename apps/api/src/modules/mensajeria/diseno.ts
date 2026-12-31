import type { BajaCorreo } from './canal.js';

/**
 * Piezas HTML de los correos (diseño 2026-11-29). Solo tablas y estilos en línea, que es lo
 * que respetan Gmail y Outlook. Todo texto que entra se escapa aquí: ninguna pieza recibe
 * HTML de los datos.
 */
const COLOR = {
  navy: '#101828',
  violeta: '#7c3aed',
  acento: '#a78bfa',
  tinte: '#f3eefe',
  fondo: '#eceef2',
  borde: '#e3e6ec',
  texto: '#334155',
  tenue: '#596579',
  claro: '#cbd5e1',
} as const;

const FUENTE = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** La frase del pie de los correos que se pueden dejar de recibir. */
export const porQueLlega = (gimnasio: string) =>
  `Te llega este correo porque tienes un plan en ${gimnasio}.`;
export const DEJAR_DE_RECIBIR = 'No quiero recibir estos avisos';

/** El isotipo que sirve el panel. */
export const logoDe = (appUrl: string) => `${appUrl}/brand/icono-192.png`;

export function escapar(texto: string): string {
  return texto
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function tabla(filas: string, estilo = '', ancho = '100%'): string {
  return `<table role="presentation" width="${ancho}" cellpadding="0" cellspacing="0" style="border-collapse:separate;${estilo}">${filas}</table>`;
}

function celda(contenido: string, estilo = '', atributos = ''): string {
  return `<td ${atributos} style="${estilo}">${contenido}</td>`;
}

const filaCon = (contenido: string, estilo = '') => `<tr>${celda(contenido, estilo)}</tr>`;

function bloque(texto: string, estilo: string): string {
  return `<div style="${estilo}">${texto}</div>`;
}

export function parrafo(texto: string): string {
  return `<p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:${COLOR.texto}">${escapar(texto)}</p>`;
}

export function nota(texto: string): string {
  return `<p style="margin:18px 0 0;font-size:13px;line-height:1.55;color:${COLOR.tenue}">${escapar(texto)}</p>`;
}

export function boton(texto: string, url: string): string {
  const enlace = `<a href="${escapar(url)}" style="display:block;padding:15px 24px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">${escapar(texto)}</a>`;
  return tabla(
    filaCon(enlace, `background:${COLOR.violeta};border-radius:10px;text-align:center`),
    'margin:4px 0 0',
  );
}

/** Datos de acceso como una credencial. */
export function credencial(gimnasio: string, filas: { rotulo: string; valor: string }[]): string {
  const chico = `font-size:12px;color:${COLOR.tenue};margin-bottom:3px`;
  const cabecera =
    bloque('Administras', chico) +
    bloque(escapar(gimnasio), `font-size:18px;font-weight:700;color:${COLOR.navy}`);
  const estilo = `font-size:16px;font-weight:700;color:${COLOR.navy};word-break:break-all`;
  const datos = filas.map(({ rotulo, valor }) =>
    filaCon(
      bloque(escapar(rotulo), chico) + bloque(escapar(valor), estilo),
      `padding:13px 18px;border-top:1px solid ${COLOR.borde}`,
    ),
  );
  return tabla(
    filaCon(cabecera, `padding:16px 18px;background:${COLOR.tinte};border-radius:12px 12px 0 0`) +
      datos.join(''),
    `border:1px solid ${COLOR.borde};border-radius:12px;margin:0 0 22px`,
  );
}

/** El carnet del socio. `idImagen` es el adjunto con su código QR. */
export function carnet(p: {
  gimnasio: string;
  nombre: string;
  datos?: [rotulo: string, valor: string][];
  idImagen?: string;
}): string {
  const columnas = (p.datos ?? []).map(([rotulo, valor]) =>
    celda(
      bloque(escapar(rotulo), `font-size:12px;color:${COLOR.acento}`) +
        bloque(escapar(valor), 'font-size:16px;font-weight:700;color:#ffffff'),
      'vertical-align:top;padding-top:14px',
    ),
  );
  const resumen = columnas.length === 0 ? '' : tabla(`<tr>${columnas.join('')}</tr>`);
  const titulo =
    bloque(escapar(p.gimnasio), `font-size:13px;color:${COLOR.claro}`) +
    bloque(escapar(p.nombre), 'font-size:24px;font-weight:700;color:#ffffff;margin-top:2px');
  const imagen = `<img src="cid:${p.idImagen ?? 'codigo-qr'}" width="210" height="210" alt="Tu código QR de acceso" style="display:block">`;
  const codigo =
    tabla(
      filaCon(imagen, 'background:#ffffff;padding:10px;border-radius:10px'),
      'margin:0 auto',
      'auto',
    ) +
    bloque(
      'Muéstralo en la entrada',
      `font-size:13px;font-weight:600;color:${COLOR.claro};margin-top:12px`,
    );
  return tabla(
    filaCon(
      titulo + resumen,
      `padding:20px 22px;background:${COLOR.navy};border-radius:14px 14px 0 0;border-top:5px solid ${COLOR.violeta}`,
    ) +
      filaCon(
        codigo,
        `padding:16px 22px 22px;background:${COLOR.navy};border-radius:0 0 14px 14px;text-align:center`,
      ),
    'margin:0 0 4px',
  );
}

const TONOS = {
  amarillo: { fondo: '#fef9c3', color: '#854d0e' },
  naranjo: { fondo: '#ffedd5', color: '#c2410c' },
} as const;

/** La fecha que importa, en grande. Si no es "dd-mm-aaaa", no muestra nada. */
export function fechaGrande(p: {
  fecha: string;
  rotulo: string;
  tono: keyof typeof TONOS;
}): string {
  const partes = /^(\d{2})-(\d{2})-\d{4}$/.exec(p.fecha);
  const mes = MESES[Number(partes?.[2]) - 1];
  if (partes === null || mes === undefined) return '';
  const { fondo, color } = TONOS[p.tono];
  const dia =
    bloque(String(Number(partes[1])), 'font-size:54px;font-weight:800;line-height:1') +
    bloque(mes, 'font-size:14px;font-weight:600');
  const izquierda = celda(
    dia,
    `width:118px;text-align:center;background:${color};color:#ffffff;border-radius:12px 0 0 12px;padding:14px 0`,
  );
  const derecha = celda(
    bloque(escapar(p.rotulo), `font-size:19px;font-weight:700;color:${color}`),
    `background:${fondo};border-radius:0 12px 12px 0;padding:16px 20px`,
  );
  return tabla(`<tr>${izquierda}${derecha}</tr>`, 'margin:0 0 20px');
}

/** Filas de rótulo y valor. */
function filasDeDatos(filas: [rotulo: string, valor: string][]): string {
  const rotuloDe = `padding:6px 0;font-size:14px;color:${COLOR.tenue}`;
  const valorDe = `padding:6px 0;font-size:15px;font-weight:700;color:${COLOR.navy}`;
  const detalle = filas.map(([rotulo, valor]) => {
    const celdas =
      celda(escapar(rotulo), rotuloDe) + celda(escapar(valor), valorDe, 'align="right"');
    return `<tr>${celdas}</tr>`;
  });
  return tabla(detalle.join(''));
}

const CAJA_DE_DATOS = 'padding:12px 22px 14px;background:#ffffff';

/** Las filas de `comprobante`, sin "Pago confirmado". */
export function datos(filas: [rotulo: string, valor: string][]): string {
  return tabla(
    filaCon(filasDeDatos(filas), CAJA_DE_DATOS),
    `border:1px solid ${COLOR.borde};border-radius:12px;margin:0 0 20px`,
  );
}

/** Un título con sus líneas debajo. */
export function lista(titulo: string, lineas: string[]): string {
  const encabezado = `<h2 style="margin:0 0 8px;font-size:16px;color:${COLOR.navy}">${escapar(titulo)}</h2>`;
  return encabezado + lineas.map(parrafo).join('');
}

/** Comprobante de un pago. */
export function comprobante(monto: string, filas: [rotulo: string, valor: string][]): string {
  const total =
    bloque('Pago confirmado', 'font-size:13px;color:#15803d;font-weight:700') +
    bloque(
      escapar(monto),
      `font-size:44px;font-weight:800;letter-spacing:-1px;color:${COLOR.navy};line-height:1.2`,
    );
  return tabla(
    filaCon(
      total,
      'background:#effcf3;padding:20px 22px;text-align:center;border-radius:12px 12px 0 0;border-bottom:2px dashed #b7e4c4',
    ) + filaCon(filasDeDatos(filas), CAJA_DE_DATOS),
    'border:1px solid #cfeeda;border-radius:12px;margin:0 0 20px',
  );
}

function marca(gimnasio: string | null, logoUrl: string | undefined): string {
  if (gimnasio !== null) {
    return bloque(escapar(gimnasio), `font-size:14px;font-weight:700;color:${COLOR.acento}`);
  }
  const logo =
    logoUrl === undefined
      ? ''
      : celda(
          `<img src="${escapar(logoUrl)}" width="34" height="34" alt="" style="display:block;border-radius:8px">`,
          'padding-right:10px',
        );
  const nombre = celda(
    `corexa <span style="color:${COLOR.acento};font-weight:600">Gym</span>`,
    'font-size:17px;font-weight:700;color:#ffffff',
  );
  return tabla(`<tr>${logo}${nombre}</tr>`, '', 'auto');
}

const ENLACE_DE_PIE = `color:${COLOR.violeta};font-weight:600;text-decoration:none`;

function pieDeBaja(baja: BajaCorreo): string {
  const enlace = `<a href="${escapar(baja.pagina)}" style="color:${COLOR.violeta};font-weight:600">${DEJAR_DE_RECIBIR}</a>`;
  return `<p style="margin:16px 0 0;max-width:520px;font-size:12px;line-height:1.6;color:${COLOR.tenue}">${escapar(porQueLlega(baja.gimnasio))} ${enlace}</p>`;
}

/**
 * El correo completo: franja oscura con la marca y el titular, cuerpo y pie. Con
 * `gimnasio` null la marca es Corexa Gym (correos a quienes administran). `baja` suma al pie el
 * enlace para dejar de recibirlos.
 */
export function paginaCorreo(
  encabezado: { gimnasio: string | null; logoUrl?: string; titular: string; bajada: string },
  cuerpo: string[],
  baja?: BajaCorreo,
): string {
  const franja =
    marca(encabezado.gimnasio, encabezado.logoUrl) +
    `<h1 style="margin:22px 0 6px;font-size:30px;line-height:1.15;letter-spacing:-0.5px;color:#ffffff">${escapar(encabezado.titular)}</h1>` +
    `<p style="margin:0;font-size:15px;line-height:1.5;color:${COLOR.claro}">${escapar(encabezado.bajada)}</p>`;
  const hoja = tabla(
    filaCon(franja, `background:${COLOR.navy};padding:28px 28px 30px;border-radius:16px 16px 0 0`) +
      filaCon('', `height:4px;line-height:4px;font-size:0;background:${COLOR.violeta}`) +
      filaCon(cuerpo.join(''), 'background:#ffffff;padding:28px;border-radius:0 0 16px 16px'),
    'max-width:520px',
  );
  const pie = `<p style="margin:16px 0 0;font-size:12px;color:${COLOR.tenue}">Corexa Gym, un producto de <a href="https://devquad.cl" style="${ENLACE_DE_PIE}">DevQuad</a></p>`;
  const salida = baja === undefined ? '' : pieDeBaja(baja);
  const fondo = tabla(
    `<tr>${celda(hoja + salida + pie, 'padding:24px 12px', 'align="center"')}</tr>`,
    `background:${COLOR.fondo}`,
  );
  return `<!doctype html><html lang="es-CL"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:${COLOR.fondo};${FUENTE}">${fondo}</body></html>`;
}
