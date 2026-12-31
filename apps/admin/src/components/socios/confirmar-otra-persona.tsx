'use client';

import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';

/** Hay alguien parecido y nada se guardó: recepción confirma que es otra persona, o vuelve. */
export function ConfirmarOtraPersona({
  mensaje,
  alVolver,
  alConfirmar,
}: Readonly<{ mensaje: string | null; alVolver: () => void; alConfirmar: () => void }>) {
  return (
    <Dialogo abierto={mensaje !== null} titulo="¿Es otra persona?" alCerrar={alVolver}>
      <p className="mb-6 text-text-strong">{mensaje}</p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alVolver}>
          Volver
        </Boton>
        <Boton onClick={alConfirmar}>Es otra persona, crear</Boton>
      </div>
    </Dialogo>
  );
}
