import {
  DIAS_ENLACE_AUTORIZACION,
  formatearFecha,
  hoyEnChile,
  TEXTO_RELACION,
  ZONA_HORARIA_CHILE,
  type Relacion,
} from '@corexa/shared';
import type { CorreoSimple } from '../mensajeria/canal.js';
import { boton, datos, lista, nota, paginaCorreo, parrafo } from '../mensajeria/diseno.js';

const horaDeChile = new Intl.DateTimeFormat('es-CL', {
  timeZone: ZONA_HORARIA_CHILE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/**
 * El correo que pide la autorización. No lleva nada escrito por quien llenó el formulario, ni el
 * nombre del menor ni el del adulto: así nadie puede mandarle un texto a otro con él.
 */
export function correoDePeticion(p: {
  destino: string;
  gimnasio: string;
  pagina: string;
  claveIdempotencia: string;
}): CorreoSimple {
  const pedido = `Una persona menor de 18 años quiere registrar sus datos en ${p.gimnasio} y te indicó como su mamá, papá o tutor. Revisa los datos y dinos si lo autorizas.`;
  const aviso = `El enlace vence en ${String(DIAS_ENLACE_AUTORIZACION)} días. Si no conoces a esta persona, ignora este correo.`;
  return {
    destino: p.destino,
    asunto: `Autoriza los datos de una persona menor de edad en ${p.gimnasio}`,
    texto: [pedido, `Revisar y responder: ${p.pagina}`, aviso].join('\n\n'),
    html: paginaCorreo(
      {
        gimnasio: p.gimnasio,
        titular: 'Necesitamos tu autorización',
        bajada: 'Son los datos de una persona menor de edad.',
      },
      [parrafo(pedido), boton('Revisar y responder', p.pagina), nota(aviso)],
    ),
    claveIdempotencia: p.claveIdempotencia,
  };
}

export interface CopiaDeAutorizacion {
  destino: string;
  gimnasio: string;
  /** Los párrafos que aceptó. */
  texto: string[];
  menor: {
    nombre: string;
    apellido: string;
    rut: string;
    fechaNacimiento: string;
    telefono: string;
    correo: string | null;
  };
  adulto: { nombre: string; rut: string; relacion: Relacion };
  respondidaEn: Date;
  claveIdempotencia: string;
}

/**
 * La constancia que recibe quien autorizó. No lleva enlace de baja ni depende de sus permisos:
 * es su respaldo.
 */
export function correoDeCopia(p: CopiaDeAutorizacion): CorreoSimple {
  const { menor, adulto } = p;
  const delMenor: [string, string][] = [
    ['Nombre', `${menor.nombre} ${menor.apellido}`],
    ['RUT', menor.rut],
    ['Fecha de nacimiento', menor.fechaNacimiento],
    ['Celular', menor.telefono],
    ...(menor.correo === null ? [] : [['Correo', menor.correo] as [string, string]]),
  ];
  const quien: [string, string][] = [
    ['Nombre', adulto.nombre],
    ['RUT', adulto.rut],
    ['Es su', TEXTO_RELACION[adulto.relacion].toLocaleLowerCase('es')],
    ['Correo', p.destino],
    [
      'Fecha',
      `${formatearFecha(hoyEnChile(p.respondidaEn))} ${horaDeChile.format(p.respondidaEn)}`,
    ],
  ];
  const enTexto = (titulo: string, filas: [string, string][]) =>
    [titulo, ...filas.map(([rotulo, valor]) => `${rotulo}: ${valor}`)].join('\n');
  return {
    destino: p.destino,
    asunto: `Copia de tu autorización en ${p.gimnasio}`,
    texto: [
      ...p.texto,
      enTexto('Datos autorizados', delMenor),
      enTexto('Quién autorizó (hora de Chile)', quien),
    ].join('\n\n'),
    html: paginaCorreo(
      {
        gimnasio: p.gimnasio,
        titular: 'Copia de tu autorización',
        bajada: 'Guárdala: es tu constancia.',
      },
      [
        ...p.texto.map(parrafo),
        lista('Datos autorizados', []),
        datos(delMenor),
        lista('Quién autorizó (hora de Chile)', []),
        datos(quien),
      ],
    ),
    claveIdempotencia: p.claveIdempotencia,
  };
}
