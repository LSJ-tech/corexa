'use client';

import {
  avisoDeRutLargo,
  esquemaCompletarRut,
  esquemaSocioDetalle,
  type SocioResumen,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { useAvisos } from '@/components/ui/avisos';
import { Boton, clasesBoton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';

const respuesta = z.object({ socio: esquemaSocioDetalle });

interface Props {
  socio: Pick<SocioResumen, 'id' | 'nombre' | 'apellido'>;
  alCompletar: () => void;
  /** Id del texto que dice de quién es el botón, cuando se repite en una lista. */
  descritoPor?: string;
}

function Formulario({
  socio,
  alCompletar,
  alCerrar,
  enviando,
  alEnviar,
}: Readonly<
  Props & { alCerrar: () => void; enviando: boolean; alEnviar: (enviando: boolean) => void }
>) {
  const [rut, setRut] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const { avisar } = useAvisos();

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setGeneral(null);
    const resultado = validar(esquemaCompletarRut, { rut });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    alEnviar(true);
    try {
      await pedir(`/v1/socios/${socio.id}/rut`, {
        metodo: 'PUT',
        cuerpo: resultado.datos,
        esquema: respuesta,
      });
      avisar('RUT guardado.');
      alCerrar();
      alCompletar();
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
    } finally {
      alEnviar(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <p className="text-text-strong">
        {socio.nombre} {socio.apellido}. Revísalo bien antes de guardar.
      </p>
      <Entrada
        etiqueta="RUT"
        placeholder="12.345.678-5"
        autoComplete="off"
        value={rut}
        error={errores.rut}
        ayuda={avisoDeRutLargo(rut)}
        onChange={(e) => {
          setRut(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar} disabled={enviando}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={enviando}>
          Guardar RUT
        </Boton>
      </div>
    </form>
  );
}

/** Botón y diálogo para poner el RUT a un socio que se importó sin él. */
export function CompletarRut(props: Readonly<Props>) {
  const [abierto, setAbierto] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const cerrar = () => {
    setAbierto(false);
  };

  return (
    <>
      <button
        type="button"
        aria-describedby={props.descritoPor}
        className={clasesBoton('suave', 'relative z-10')}
        onClick={() => {
          setAbierto(true);
        }}
      >
        Completar RUT
      </button>
      {abierto && (
        <Dialogo abierto titulo="Completar RUT" alCerrar={cerrar} bloqueado={enviando}>
          <Formulario {...props} alCerrar={cerrar} enviando={enviando} alEnviar={setEnviando} />
        </Dialogo>
      )}
    </>
  );
}
