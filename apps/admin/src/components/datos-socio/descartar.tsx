'use client';

import { useState } from 'react';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';

/** Descartar pide confirmación: lo enviado se borra. */
export function Descartar({
  deshabilitado,
  alDescartar,
}: Readonly<{ deshabilitado: boolean; alDescartar: () => Promise<void> }>) {
  const [abierto, setAbierto] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const cerrar = () => {
    setAbierto(false);
  };

  async function confirmar() {
    setOcupado(true);
    await alDescartar();
    setOcupado(false);
    cerrar();
  }

  return (
    <>
      <Boton
        variante="secundario"
        disabled={deshabilitado}
        onClick={() => {
          setAbierto(true);
        }}
      >
        Descartar
      </Boton>
      <Dialogo
        abierto={abierto}
        titulo="¿Descartar estos datos?"
        bloqueado={ocupado}
        alCerrar={cerrar}
      >
        <p className="mb-6 text-text-strong">
          Lo que envió se borra y la ficha no cambia. No se puede deshacer.
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton variante="secundario" disabled={ocupado} onClick={cerrar}>
            Cancelar
          </Boton>
          <Boton variante="peligro" cargando={ocupado} onClick={() => void confirmar()}>
            Descartar
          </Boton>
        </div>
      </Dialogo>
    </>
  );
}
