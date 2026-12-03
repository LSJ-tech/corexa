'use client';

import { esRutValido, formatearRut, type RespuestaCartel } from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { Boton } from '@/components/ui/boton';
import { Casilla, Entrada } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { CartelInactivo, DemasiadosIntentos, marcarConCartel } from './api';
import { leerRut, recordarRut } from './rut-recordado';

export const TEXTO_INACTIVO = 'Este cartel ya no está activo. Acércate a recepción.';
export const TEXTO_SIN_CONEXION = 'Sin conexión, intenta en un momento.';

function textoDeError(error: unknown): string {
  if (error instanceof DemasiadosIntentos) {
    return 'Demasiados intentos. Usa la tablet o acércate a recepción.';
  }
  if (error instanceof CartelInactivo) return TEXTO_INACTIVO;
  return TEXTO_SIN_CONEXION;
}

/** Formulario del socio: su RUT, o un toque si el celular ya lo recuerda. */
export function MarcarIngreso({ codigo }: Readonly<{ codigo: string }>) {
  const [recordado, setRecordado] = useState(leerRut);
  const [rut, setRut] = useState('');
  const [recordar, setRecordar] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorRut, setErrorRut] = useState<string | undefined>(undefined);
  const [listo, setListo] = useState<RespuestaCartel | null>(null);

  async function marcar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const elegido = recordado ?? rut;
    // El dígito verificador se revisa aquí: el servidor no dice si el RUT es de un socio.
    if (!esRutValido(elegido)) {
      setErrorRut('Revisa tu RUT, parece mal escrito.');
      return;
    }
    setErrorRut(undefined);
    setError(null);
    setEnviando(true);
    try {
      const respuesta = await marcarConCartel(codigo, elegido);
      setListo(respuesta);
      // Un RUT que no habilitó el ingreso no se guarda: pudo escribirse mal o ser de otra persona.
      if (recordado === null && recordar && respuesta.resultado !== 'no_habilitado') {
        recordarRut(formatearRut(elegido));
      }
    } catch (error_) {
      setError(textoDeError(error_));
    } finally {
      setEnviando(false);
    }
  }

  function usarOtro() {
    recordarRut(null);
    setRecordado(null);
    setRut('');
    setError(null);
  }

  if (listo?.resultado === 'no_habilitado') {
    // Con el bloqueo encendido, quien debe y quien no está inscrito ven este mismo mensaje.
    return (
      <div className="flex flex-col gap-4 text-left">
        <p
          role="alert"
          className="rounded-control bg-estado-moroso-fondo px-4 py-3 text-lg font-bold text-estado-moroso"
        >
          {listo.mensaje}
        </p>
        <Boton
          variante="secundario"
          onClick={() => {
            setListo(null);
          }}
        >
          Volver
        </Boton>
      </div>
    );
  }

  if (listo !== null) {
    return (
      <output className="block text-lg font-semibold text-text-titulo">{listo.mensaje}</output>
    );
  }

  return (
    <form onSubmit={(e) => void marcar(e)} className="flex flex-col gap-4 text-left" noValidate>
      {recordado === null ? (
        <>
          <Entrada
            etiqueta="RUT"
            placeholder="12.345.678-5"
            autoComplete="off"
            autoCapitalize="characters"
            value={rut}
            error={errorRut}
            onChange={(e) => {
              setRut(e.target.value);
            }}
          />
          <Casilla
            etiqueta="Recordar mi RUT en este celular"
            checked={recordar}
            onChange={(e) => {
              setRecordar(e.target.checked);
            }}
          />
        </>
      ) : (
        <p className="cifras text-center text-xl font-bold text-text-titulo">{recordado}</p>
      )}
      <AlertaFormulario mensaje={error} />
      <Boton type="submit" cargando={enviando} anchoCompleto>
        Marcar mi ingreso
      </Boton>
      {recordado !== null && (
        <Boton variante="fantasma" onClick={usarOtro}>
          Usar otro RUT
        </Boton>
      )}
      <p className="text-center text-xs text-text-muted">
        Usamos tu RUT solo para registrar tu ingreso.
      </p>
    </form>
  );
}
