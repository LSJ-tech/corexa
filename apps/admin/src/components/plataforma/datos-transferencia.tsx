'use client';

import { esquemaAjustesPlataforma, esquemaEditarAjustes } from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { AreaTexto } from '@/components/ui/campo';
import { AlertaFormulario, ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

function Formulario({
  inicial,
  alGuardar,
}: Readonly<{ inicial: string; alGuardar: (texto: string) => void }>) {
  const [texto, setTexto] = useState(inicial);
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaEditarAjustes, { datosTransferencia: texto });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGeneral(null);
    setGuardando(true);
    try {
      const guardado = await pedir('/v1/plataforma/ajustes', {
        metodo: 'PUT',
        cuerpo: resultado.datos,
        esquema: esquemaAjustesPlataforma,
      });
      alGuardar(guardado.datosTransferencia ?? '');
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="mt-3 flex flex-col gap-3" noValidate>
      <AlertaFormulario mensaje={general} />
      <AreaTexto
        etiqueta="Datos para transferir"
        value={texto}
        maxLength={1000}
        rows={6}
        ayuda="Lo ve el administrador de cada gimnasio en Mi suscripción. Por ejemplo: banco, tipo y número de cuenta, nombre, RUT y correo para el comprobante."
        {...(errores.datosTransferencia === undefined ? {} : { error: errores.datosTransferencia })}
        onChange={(e) => {
          setTexto(e.target.value);
        }}
      />
      <div>
        <Boton type="submit" cargando={guardando} disabled={texto.trim() === inicial.trim()}>
          Guardar datos
        </Boton>
      </div>
    </form>
  );
}

/** Los datos bancarios que se muestran a los gimnasios para que te transfieran. */
export function DatosTransferencia() {
  const { avisar } = useAvisos();
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/plataforma/ajustes', { esquema: esquemaAjustesPlataforma }),
    'plataforma-ajustes',
  );
  return (
    <Tarjeta className="mt-5">
      <TituloPanel titulo="Datos para transferir" />
      {cargando && <Esqueleto filas={1} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && (
        <Formulario
          key={datos.datosTransferencia ?? ''}
          inicial={datos.datosTransferencia ?? ''}
          alGuardar={() => {
            avisar('Los datos para transferir se guardaron.');
            recargar();
          }}
        />
      )}
    </Tarjeta>
  );
}
