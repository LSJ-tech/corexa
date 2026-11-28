'use client';

import { useState } from 'react';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';

/** Muestra una única vez la contraseña temporal de un usuario recién creado. */
export function PasswordTemporal({
  datos,
  alCerrar,
}: Readonly<{
  datos: { email: string; password: string; avisoCorreo?: string } | null;
  alCerrar: () => void;
}>) {
  const [copiado, setCopiado] = useState(false);
  return (
    <Dialogo abierto={datos !== null} titulo="Contraseña temporal" alCerrar={alCerrar}>
      {datos !== null && (
        <div className="flex flex-col gap-4">
          <p className="text-text-strong">
            Entrégale esta contraseña a <strong>{datos.email}</strong>. Deberá cambiarla la primera
            vez que entre. <strong>No se vuelve a mostrar.</strong>
          </p>
          {datos.avisoCorreo !== undefined && (
            <p className="text-sm text-text-strong">{datos.avisoCorreo}</p>
          )}
          <p className="cifras rounded-control bg-surface px-4 py-3 text-center font-mono text-xl font-bold tracking-wider text-text-titulo select-all">
            {datos.password}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Boton
              variante="secundario"
              onClick={() => {
                void navigator.clipboard.writeText(datos.password).then(() => {
                  setCopiado(true);
                });
              }}
            >
              {copiado ? 'Copiada' : 'Copiar'}
            </Boton>
            <Boton
              onClick={() => {
                setCopiado(false);
                alCerrar();
              }}
            >
              Listo
            </Boton>
          </div>
        </div>
      )}
    </Dialogo>
  );
}
