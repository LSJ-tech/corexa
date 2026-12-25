'use client';

import {
  esquemaAjustesPlataforma,
  esquemaEditarAjustes,
  type AjustesPlataforma,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Casilla, Entrada } from '@/components/ui/campo';
import { AlertaFormulario, ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

function Formulario({
  inicial,
  alGuardar,
}: Readonly<{ inicial: AjustesPlataforma; alGuardar: () => void }>) {
  const { avisar } = useAvisos();
  const correoGuardado = inicial.correoAlertas ?? '';
  const [avisos, setAvisos] = useState(inicial.avisosVencimiento);
  const [correo, setCorreo] = useState(correoGuardado);
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const correoCambiado = correo.trim() !== correoGuardado;

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setGeneral(null);
    const resultado = validar(esquemaEditarAjustes, {
      avisosVencimiento: avisos,
      // El campo vacío quita el correo.
      correoAlertas: correo.trim() === '' ? null : correo,
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      await pedir('/v1/plataforma/ajustes', {
        metodo: 'PUT',
        cuerpo: resultado.datos,
        esquema: esquemaAjustesPlataforma,
      });
      alGuardar();
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
    } finally {
      setGuardando(false);
    }
  }

  async function pedirMuestra() {
    setGeneral(null);
    setEnviando(true);
    try {
      await pedir('/v1/plataforma/avisos/muestra', { metodo: 'POST' });
      avisar('Te enviamos dos correos de muestra. Si no llegan, revisa la carpeta de spam.');
    } catch (error_) {
      setGeneral(erroresDeApi(error_).general);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="mt-3 flex flex-col gap-3" noValidate>
      <AlertaFormulario mensaje={general} />
      <Casilla
        role="switch"
        etiqueta="Avisar a los gimnasios cuando vence su mensualidad"
        descripcion="5 días antes y el día que vence. En prueba, 3 días antes."
        checked={avisos}
        onChange={(e) => {
          setAvisos(e.target.checked);
        }}
      />
      <Entrada
        etiqueta="Correo para alertas"
        type="email"
        inputMode="email"
        autoComplete="email"
        value={correo}
        ayuda="Fallas del sistema y pagos que esperan tu respuesta."
        {...(errores.correoAlertas === undefined ? {} : { error: errores.correoAlertas })}
        onChange={(e) => {
          setCorreo(e.target.value);
        }}
      />
      <div className="flex flex-col gap-2 sm:flex-row">
        <Boton
          type="submit"
          cargando={guardando}
          disabled={avisos === inicial.avisosVencimiento && !correoCambiado}
        >
          Guardar
        </Boton>
        {/* La muestra va a la dirección guardada: con un cambio pendiente no se ofrece. */}
        <Boton
          variante="secundario"
          cargando={enviando}
          disabled={correoGuardado === '' || correoCambiado}
          onClick={() => void pedirMuestra()}
        >
          Enviarme una muestra
        </Boton>
      </div>
    </form>
  );
}

/** Los correos de COREXA: el aviso de vencimiento a los gimnasios y las alertas al superadmin. */
export function AvisosCorreo() {
  const { avisar } = useAvisos();
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/plataforma/ajustes', { esquema: esquemaAjustesPlataforma }),
    'plataforma-ajustes-avisos',
  );
  return (
    <Tarjeta className="mt-5">
      <TituloPanel titulo="Avisos por correo" />
      {cargando && <Esqueleto filas={2} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && (
        <Formulario
          inicial={datos}
          alGuardar={() => {
            avisar('Los avisos por correo se guardaron.');
            recargar();
          }}
        />
      )}
    </Tarjeta>
  );
}
