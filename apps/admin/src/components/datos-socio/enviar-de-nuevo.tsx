'use client';

import { esquemaEnviarAutorizacion } from '@corexa/shared';
import { useState } from 'react';
import { Entrada } from '@/components/ui/campo';
import type { PropsAccionesAutorizacion } from './autorizacion';
import { DialogoAutorizacion } from './dialogo-autorizacion';

/** Manda otro enlace; el correo se puede corregir antes. */
export function EnviarDeNuevo({
  envio,
  autorizacion,
  alActualizar,
  alConflicto,
}: Readonly<PropsAccionesAutorizacion>) {
  const [correo, setCorreo] = useState(autorizacion.correo);
  return (
    <DialogoAutorizacion
      boton="Enviar de nuevo"
      titulo="Enviar de nuevo"
      ruta={`/v1/datos-socio/${envio.id}/autorizacion/enviar`}
      esquema={esquemaEnviarAutorizacion}
      cuerpo={{ veces: envio.veces, correo }}
      alAbrir={() => {
        setCorreo(autorizacion.correo);
      }}
      alActualizar={alActualizar}
      alConflicto={alConflicto}
    >
      {(errores) => (
        <Entrada
          etiqueta="Su correo"
          type="email"
          inputMode="email"
          autoComplete="off"
          value={correo}
          error={errores.correo}
          onChange={(e) => {
            setCorreo(e.target.value);
          }}
        />
      )}
    </DialogoAutorizacion>
  );
}
