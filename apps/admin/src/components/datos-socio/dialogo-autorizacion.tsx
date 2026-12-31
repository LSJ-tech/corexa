'use client';

import { esquemaUnEnvio } from '@corexa/shared';
import { useState, type ReactNode, type SubmitEvent } from 'react';
import type { z } from 'zod';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { ErrorApi, pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';

/**
 * Un botón de recepción sobre la petición al adulto: abre su formulario, lo valida y lo manda.
 * Un conflicto (el envío cambió o ya lo revisaron) cierra el diálogo y se muestra en el envío.
 */
export function DialogoAutorizacion<T>({
  boton,
  titulo,
  ruta,
  esquema,
  cuerpo,
  alAbrir,
  alActualizar,
  alConflicto,
  children,
}: Readonly<{
  boton: string;
  titulo: string;
  ruta: string;
  esquema: z.ZodType<T>;
  cuerpo: unknown;
  /** Para que el formulario parta de nuevo. */
  alAbrir: () => void;
  alActualizar: () => void;
  alConflicto: (mensaje: string) => void;
  children: (errores: ErroresCampos) => ReactNode;
}>) {
  const [abierto, setAbierto] = useState(false);
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const cerrar = () => {
    setAbierto(false);
  };

  function fallar(causa: unknown) {
    if (causa instanceof ErrorApi && (causa.estado === 404 || causa.estado === 409)) {
      cerrar();
      alConflicto(causa.message);
      return;
    }
    const { campos, general: mensaje } = erroresDeApi(causa);
    setErrores(campos);
    setGeneral(mensaje);
  }

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setGeneral(null);
    const resultado = validar(esquema, cuerpo);
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setOcupado(true);
    try {
      await pedir(ruta, { metodo: 'POST', cuerpo: resultado.datos, esquema: esquemaUnEnvio });
      cerrar();
      alActualizar();
    } catch (error_) {
      fallar(error_);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <>
      <Boton
        variante="secundario"
        onClick={() => {
          alAbrir();
          setErrores({});
          setGeneral(null);
          setAbierto(true);
        }}
      >
        {boton}
      </Boton>
      <Dialogo abierto={abierto} titulo={titulo} bloqueado={ocupado} alCerrar={cerrar}>
        <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
          {children(errores)}
          <AlertaFormulario mensaje={general} />
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Boton variante="secundario" disabled={ocupado} onClick={cerrar}>
              Cancelar
            </Boton>
            <Boton type="submit" cargando={ocupado}>
              {boton}
            </Boton>
          </div>
        </form>
      </Dialogo>
    </>
  );
}
