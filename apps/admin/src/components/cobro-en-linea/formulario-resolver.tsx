'use client';

import { useState, type SubmitEvent } from 'react';
import { Boton } from '@/components/ui/boton';
import { AreaTexto } from '@/components/ui/campo';
import type { ErroresCampos } from '@/lib/formularios';

type Validacion = { ok: true; datos: { nota: string } } | { ok: false; errores: ErroresCampos };

/** La nota con que se marca como resuelto un pago por revisar (de un socio o de un gimnasio). */
export function FormularioResolver({
  resumen,
  aviso,
  ayuda,
  enviando,
  validarNota,
  alGuardar,
  alCancelar,
}: Readonly<{
  /** De quién es el pago y cuánto. */
  resumen: string;
  /** Algo que conviene saber antes de resolver. */
  aviso?: string;
  ayuda: string;
  enviando: boolean;
  validarNota: (nota: string) => Validacion;
  alGuardar: (nota: string) => void;
  alCancelar: () => void;
}>) {
  const [nota, setNota] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});

  function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validarNota(nota);
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    alGuardar(resultado.datos.nota);
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4" noValidate>
      <p className="text-text-strong">{resumen}</p>
      {aviso !== undefined && <p className="text-sm text-text-strong">{aviso}</p>}
      <AreaTexto
        etiqueta="Qué hiciste"
        ayuda={ayuda}
        maxLength={300}
        value={nota}
        error={errores.nota}
        onChange={(e) => {
          setNota(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" disabled={enviando} onClick={alCancelar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={enviando}>
          Marcar como resuelto
        </Boton>
      </div>
    </form>
  );
}
