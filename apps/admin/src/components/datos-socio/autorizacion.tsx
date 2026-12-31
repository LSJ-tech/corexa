'use client';

import {
  formatearFecha,
  hoyEnChile,
  TEXTO_RELACION,
  type AutorizacionEnvio,
  type EnvioDatos,
  type Relacion,
} from '@corexa/shared';
import { EnviarDeNuevo } from './enviar-de-nuevo';
import { AutorizoEnRecepcion } from './autorizo-en-recepcion';

/** El día de Chile de un instante que mandó la API. */
export const diaDe = (instante: string): string => formatearFecha(hoyEnChile(new Date(instante)));

/** "Ana Ejemplo (mamá)". */
export const nombreYRelacion = (adulto: string, relacion: Relacion): string =>
  `${adulto} (${TEXTO_RELACION[relacion].toLowerCase()})`;

function detalle(autorizacion: AutorizacionEnvio): string {
  const { estado, adulto, relacion, correo, enviadoEn, respondidaEn } = autorizacion;
  const quien = nombreYRelacion(adulto, relacion);
  // Una respuesta siempre trae su fecha.
  const respondida = respondidaEn === null ? '' : diaDe(respondidaEn);
  switch (estado) {
    case 'aceptada':
      return `Autorizado por ${quien} el ${respondida}`;
    case 'rechazada':
      return `${adulto} no autorizó estos datos el ${respondida}. Descártalos.`;
    case 'vencida':
      return 'El enlace venció sin respuesta. Envía otro.';
    case 'bloqueada':
      return 'El enlace se bloqueó por 5 RUT equivocados. Envía otro.';
    case 'pendiente':
      return enviadoEn === null
        ? `No pudimos enviarle el correo a ${adulto}. Envíalo de nuevo.`
        : `Falta que ${quien} autorice. Le escribimos a ${correo} el ${diaDe(enviadoEn)}.`;
  }
}

/** Solo un dato de contacto: los avisos van a su adulto. */
export function CorreoDelMenor({ correo }: Readonly<{ correo: string | null }>) {
  if (correo === null) return null;
  return <p className="text-sm break-words text-text-strong">Correo del menor: {correo}</p>;
}

export interface PropsAccionesAutorizacion {
  envio: EnvioDatos;
  autorizacion: AutorizacionEnvio;
  alActualizar: () => void;
  /** El envío cambió o ya lo revisaron. */
  alConflicto: (mensaje: string) => void;
}

/** Cómo va la autorización del adulto y, si aún no responde, lo que puede hacer recepción. */
export function Autorizacion(props: Readonly<PropsAccionesAutorizacion>) {
  const { estado } = props.autorizacion;
  const respondida = estado === 'aceptada' || estado === 'rechazada';
  return (
    <div className="flex flex-col gap-2 rounded-control border border-borde bg-surface px-3 py-2">
      <p className="cifras text-sm font-medium break-words text-text-titulo">
        {detalle(props.autorizacion)}
      </p>
      <CorreoDelMenor correo={props.autorizacion.correoMenor} />
      {!respondida && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <EnviarDeNuevo {...props} />
          <AutorizoEnRecepcion {...props} />
        </div>
      )}
    </div>
  );
}
