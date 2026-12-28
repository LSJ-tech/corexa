// Las tres páginas legales en HTML, a partir de los textos. Los escribe `construir.js`.
import type { DocumentoLegal, SeccionLegal } from '../../admin/src/legal/tipos.ts';
import { terminosDeUso } from '../../admin/src/legal/terminos-de-uso.ts';
import {
  type DatosPublicos,
  eliminarDatos,
  politicaDePrivacidad,
  proveedorEnTerminos,
} from './textos.ts';

const MARCADORES: DatosPublicos = {
  proveedor: '[nombre de quien presta el servicio]',
  correo: '[correo de contacto]',
};

const CARACTERES_DE_CONTROL = /[\p{Cc}\u2028\u2029]/u;
const CORREO = /^[^\s@<>"'&?#%/]+@[^\s@<>"'&?#%/]+$/;

function esNombre(valor: string): boolean {
  return valor.trim().length >= 3 && valor.length <= 120 && !CARACTERES_DE_CONTROL.test(valor);
}

function esCorreo(valor: string): boolean {
  if (!CORREO.test(valor)) return false;
  const dominio = valor.slice(valor.indexOf('@') + 1);
  return dominio.includes('.') && !dominio.startsWith('.') && !dominio.endsWith('.');
}

const VARIABLES = [
  { campo: 'proveedor', nombre: 'SITIO_PROVEEDOR', esValido: esNombre },
  { campo: 'correo', nombre: 'SITIO_CORREO', esValido: esCorreo },
] as const;

export interface LecturaDeDatos {
  datos: DatosPublicos;
  /** Verdadero si no quedó ningún marcador. */
  completos: boolean;
  errores: string[];
}

/** Lee las variables de entorno; lo que falte queda como un marcador a la vista. */
export function leerDatos(
  entorno: Readonly<Record<string, string | undefined>>,
  obligatorios: boolean,
): LecturaDeDatos {
  const datos = { ...MARCADORES };
  const errores: string[] = [];
  let completos = true;
  for (const { campo, nombre, esValido } of VARIABLES) {
    const valor = entorno[nombre] ?? '';
    if (valor === '') {
      completos = false;
      if (obligatorios) errores.push(`Falta ${nombre}.`);
    } else if (esValido(valor)) {
      datos[campo] = valor;
    } else {
      errores.push(`${nombre} no tiene la forma esperada.`);
    }
  }
  return { datos, completos, errores };
}

function escapar(texto: string): string {
  return texto
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Escapa el texto y después convierte en enlace solo el correo y la dirección para eliminar. */
function conEnlaces(texto: string, correo: string): string {
  const html = escapar(texto).replaceAll(
    'corexa.cl/eliminar-datos',
    '<a href="/eliminar-datos">corexa.cl/eliminar-datos</a>',
  );
  if (correo === MARCADORES.correo) return html;
  const seguro = escapar(correo);
  return html.replaceAll(seguro, `<a href="mailto:${seguro}">${seguro}</a>`);
}

function parrafoHtml(parrafo: string | readonly string[], correo: string): string {
  if (typeof parrafo === 'string') return `<p>${conEnlaces(parrafo, correo)}</p>`;
  const items = parrafo.map((item) => `<li>${conEnlaces(item, correo)}</li>`);
  return `<ul>${items.join('')}</ul>`;
}

function seccionHtml({ titulo, parrafos }: SeccionLegal, correo: string): string {
  const cuerpo = parrafos.map((parrafo) => parrafoHtml(parrafo, correo));
  return [`<section>`, `<h2>${escapar(titulo)}</h2>`, ...cuerpo, `</section>`].join('\n');
}

interface Pagina {
  nombre: string;
  descripcion: string;
  documento: DocumentoLegal;
}

function paginaHtml({ nombre, descripcion, documento }: Pagina, lectura: LecturaDeDatos): string {
  const titulo = escapar(documento.titulo);
  const fecha = escapar(documento.version.split('-').reverse().join('-'));
  const robots = lectura.completos ? '' : '\n    <meta name="robots" content="noindex" />';
  const secciones = documento.secciones.map((s) => seccionHtml(s, lectura.datos.correo));
  return `<!doctype html>
<html lang="es-CL">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${titulo} | Corexa Gym</title>
    <meta name="description" content="${escapar(descripcion)}" />${robots}
    <meta name="theme-color" content="#101828" />
    <link rel="canonical" href="https://corexa.cl/${nombre}" />
    <link rel="icon" href="/marca/corexa-isotipo.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="/estilos.css" />
  </head>
  <body>
    <a class="saltar" href="#contenido">Saltar al contenido</a>

    <header class="cabecera">
      <div class="contenedor cabecera__fila">
        <a class="cabecera__logo" href="/" aria-label="Corexa Gym, inicio">
          <img
            src="/marca/corexa-logo-horizontal-oscuro.svg"
            alt="Corexa Gym"
            width="420"
            height="110"
          />
        </a>
        <nav class="cabecera__menu" aria-label="Principal">
          <a class="boton boton--borde boton--chico" href="https://app.corexa.cl">Ingresar al sistema</a>
        </nav>
      </div>
    </header>

    <main id="contenido" class="legal">
      <div class="contenedor legal__columna">
<h1>${titulo}</h1>
<p class="legal__fecha">Última actualización: ${fecha}</p>
${secciones.join('\n')}
      </div>
    </main>

    <footer class="pie">
      <div class="contenedor">
        <nav class="pie__enlaces" aria-label="Legal">
          <a href="/">Inicio</a>
          <a href="/privacidad">Privacidad</a>
          <a href="/terminos">Términos</a>
          <a href="/eliminar-datos">Eliminar tus datos</a>
        </nav>
      </div>
    </footer>
  </body>
</html>
`;
}

/** El contenido de cada archivo que se escribe, por nombre. */
export function paginasLegales(lectura: LecturaDeDatos): Record<string, string> {
  const { datos } = lectura;
  const paginas: Pagina[] = [
    {
      nombre: 'privacidad',
      descripcion: 'Qué datos personales trata Corexa Gym, para qué y cuáles son tus derechos.',
      documento: politicaDePrivacidad(datos),
    },
    {
      nombre: 'terminos',
      descripcion:
        'Términos de uso de Corexa Gym y acuerdo de tratamiento de datos con cada gimnasio.',
      documento: terminosDeUso(proveedorEnTerminos(datos)),
    },
    {
      nombre: 'eliminar-datos',
      descripcion: 'Cómo pedir que se eliminen tus datos personales de Corexa Gym.',
      documento: eliminarDatos(datos),
    },
  ];
  return Object.fromEntries(
    paginas.map((pagina) => [`${pagina.nombre}.html`, paginaHtml(pagina, lectura)]),
  );
}
