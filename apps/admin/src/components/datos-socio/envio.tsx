'use client';

import { textoEnviado } from '@corexa/shared';
import { useEffect, useId, useRef } from 'react';
import { RevisarEnvio, type PropsRevisarEnvio } from './revisar-envio';

/** Un envío de la lista: cerrado muestra quién y cuándo; abierto, su revisión. */
export function Envio({
  abierto,
  enfocar,
  alAlternar,
  ...revision
}: Readonly<PropsRevisarEnvio & { abierto: boolean; enfocar: boolean; alAlternar: () => void }>) {
  const { envio } = revision;
  const boton = useRef<HTMLButtonElement>(null);
  const idCuerpo = useId();

  useEffect(() => {
    if (enfocar) boton.current?.focus();
  }, [enfocar]);

  return (
    <li>
      <h2>
        <button
          ref={boton}
          type="button"
          aria-expanded={abierto}
          aria-controls={abierto ? idCuerpo : undefined}
          onClick={alAlternar}
          className="flex w-full flex-col items-start px-4 py-3 text-left hover:bg-surface focus-visible:-outline-offset-2"
        >
          <span className="text-base font-semibold text-text-titulo">
            {envio.nombre} {envio.apellido}
          </span>{' '}
          <span className="cifras text-sm font-normal text-text-muted">
            {textoEnviado(new Date(envio.enviadoEn), new Date())}
            {envio.veces > 1 && ` · Enviado ${String(envio.veces)} veces`}
          </span>
          {envio.autorizacion?.estado === 'pendiente' && (
            <span className="text-sm font-medium text-text-strong">
              {' '}
              Esperando a {envio.autorizacion.adulto}
            </span>
          )}
        </button>
      </h2>
      {abierto && (
        <div id={idCuerpo}>
          <RevisarEnvio {...revision} />
        </div>
      )}
    </li>
  );
}
