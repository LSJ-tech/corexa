'use client';

import { useState, type SubmitEvent } from 'react';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { erroresDeApi } from '@/lib/formularios';

interface Props {
  abierto: boolean;
  titulo: string;
  descripcion: string;
  textoBoton: string;
  /** Rojo para lo que corta el acceso o no se puede deshacer. */
  peligro?: boolean;
  alCerrar: () => void;
  /** Si falla, lanza el error y el diálogo lo muestra sin cerrarse. */
  alConfirmar: (motivo: string) => Promise<void>;
}

function Cuerpo({
  descripcion,
  textoBoton,
  peligro,
  alCerrar,
  alConfirmar,
}: Readonly<Omit<Props, 'abierto' | 'titulo'>>) {
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [general, setGeneral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (motivo.trim().length < 3) {
      setError('Escribe el motivo (al menos 3 letras).');
      return;
    }
    setError(undefined);
    setEnviando(true);
    try {
      await alConfirmar(motivo.trim());
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setError(campos.motivo);
      setGeneral(mensaje);
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <p className="text-text-strong">{descripcion}</p>
      <AlertaFormulario mensaje={general} />
      <Entrada
        etiqueta="Motivo"
        value={motivo}
        {...(error === undefined ? {} : { error })}
        maxLength={300}
        onChange={(e) => {
          setMotivo(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar} disabled={enviando}>
          Cancelar
        </Boton>
        <Boton
          type="submit"
          variante={peligro === false ? 'primario' : 'peligro'}
          cargando={enviando}
        >
          {textoBoton}
        </Boton>
      </div>
    </form>
  );
}

/** Pide un motivo antes de una acción delicada (suspender, cancelar, anular un pago). */
export function DialogoMotivo({ abierto, titulo, alCerrar, ...resto }: Readonly<Props>) {
  return (
    <Dialogo abierto={abierto} titulo={titulo} alCerrar={alCerrar}>
      {abierto && <Cuerpo alCerrar={alCerrar} {...resto} />}
    </Dialogo>
  );
}
