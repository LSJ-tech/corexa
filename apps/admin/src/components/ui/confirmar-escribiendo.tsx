'use client';

import { mismoTexto } from '@corexa/shared';
import { useState, type ReactNode } from 'react';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { erroresDeApi } from '@/lib/formularios';

interface PropsConfirmacion {
  etiqueta: string;
  /** Lo que hay que escribir para encender el botón. */
  esperado: string;
  textoBoton: string;
  mensajeFalla: string;
  enviar: (escrito: string) => Promise<unknown>;
  alEliminar: () => void;
  alCerrar: () => void;
  children: ReactNode;
}

/** Para lo que no se puede deshacer: el botón se enciende al escribir el dato que se pide. */
export function ConfirmarEscribiendo({
  etiqueta,
  esperado,
  textoBoton,
  mensajeFalla,
  enviar,
  alEliminar,
  alCerrar,
  children,
}: Readonly<PropsConfirmacion>) {
  const [escrito, setEscrito] = useState('');
  const [general, setGeneral] = useState<string | null>(null);
  const [eliminando, setEliminando] = useState(false);
  const coincide = mismoTexto(escrito, esperado);

  async function eliminar(evento: { preventDefault: () => void }) {
    evento.preventDefault();
    if (!coincide) return;
    setGeneral(null);
    setEliminando(true);
    try {
      await enviar(escrito);
      alEliminar();
    } catch (error_) {
      setGeneral(erroresDeApi(error_).general ?? mensajeFalla);
      setEliminando(false);
    }
  }

  return (
    <form onSubmit={(e) => void eliminar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      {children}
      <Entrada
        etiqueta={etiqueta}
        autoComplete="off"
        value={escrito}
        onChange={(e) => {
          setEscrito(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar} disabled={eliminando}>
          Cancelar
        </Boton>
        <Boton type="submit" variante="peligro" cargando={eliminando} disabled={!coincide}>
          {textoBoton}
        </Boton>
      </div>
    </form>
  );
}
