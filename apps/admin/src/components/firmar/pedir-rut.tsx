'use client';

import {
  esquemaDatosFirma,
  esquemaVerFirma,
  MENSAJE_RUT_NO_COINCIDE,
  type DatosFirma,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar } from '@/lib/formularios';
import type { Final } from './firma';

/** Antes de mostrar de quién se trata se pide el RUT del menor. */
export function PedirRut({
  ruta,
  alVer,
  alCerrarse,
}: Readonly<{
  ruta: string;
  alVer: (datos: Extract<DatosFirma, { tipo: 'datos' }>, rut: string) => void;
  /** El enlace dejó de servir mientras se escribía. */
  alCerrarse: (final: Final) => void;
}>) {
  const [rut, setRut] = useState('');
  const [error, setError] = useState<string>();
  const [general, setGeneral] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function continuar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setGeneral(null);
    const resultado = validar(esquemaVerFirma, { rut });
    if (!resultado.ok) {
      setError(resultado.errores.rut);
      return;
    }
    setError(undefined);
    setOcupado(true);
    try {
      const respuesta = await pedir(`${ruta}/ver`, {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: esquemaDatosFirma,
      });
      if (respuesta.tipo === 'datos') alVer(respuesta, resultado.datos.rut);
      else if (respuesta.tipo === 'no_disponible') alCerrarse(respuesta);
      else setError(MENSAJE_RUT_NO_COINCIDE);
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setError(campos.rut);
      setGeneral(mensaje);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <form onSubmit={(e) => void continuar(e)} className="flex flex-col gap-4" noValidate>
      <Entrada
        etiqueta="Su RUT"
        autoComplete="off"
        autoCapitalize="characters"
        placeholder="12.345.678-5"
        value={rut}
        error={error}
        onChange={(e) => {
          setRut(e.target.value);
        }}
      />
      <AlertaFormulario mensaje={general} />
      <Boton type="submit" cargando={ocupado} anchoCompleto>
        Continuar
      </Boton>
    </form>
  );
}
