'use client';

import { codigoDeActivacion, normalizarCodigoActivacion } from '@corexa/shared';
import { useRef, useState, type SubmitEvent } from 'react';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { activarTablet, CodigoRechazado } from './api';
import { dormir } from './usar-camara';

export const SIN_CONEXION = 'Sin conexión, intenta en un momento.';
/** Antes de que la cámara vuelva a probar un código que no alcanzó a llegar. */
const PAUSA_REINTENTO_MS = 4000;
/** Sobra para el código con guion o espacios; la API rechaza más de 40. */
const LARGO_MAXIMO_CAMPO = 20;

/** Activar con el código, venga de la cámara o del teclado, sin dos envíos a la vez. */
export function useActivacion(alActivarse: (gimnasio: string) => void) {
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const enCurso = useRef(false);
  /** El último que no sirvió: la cámara lo sigue viendo y agotaría los intentos en segundos. */
  const rechazado = useRef<string | null>(null);

  /** `false` si no se pudo preguntar: ese código se puede volver a intentar. */
  async function activar(codigo: string): Promise<boolean> {
    if (enCurso.current) return true;
    enCurso.current = true;
    setEnviando(true);
    try {
      const gimnasio = await activarTablet(codigo);
      rechazado.current = null;
      setMensaje(null);
      alActivarse(gimnasio);
      return true;
    } catch (error) {
      if (!(error instanceof CodigoRechazado)) {
        setMensaje(SIN_CONEXION);
        return false;
      }
      rechazado.current = normalizarCodigoActivacion(codigo);
      setMensaje(error.message);
      return true;
    } finally {
      enCurso.current = false;
      setEnviando(false);
    }
  }

  /** Lo que ve la cámara: cualquier otro QR, como el de un socio, no hace nada. */
  async function leerQr(texto: string): Promise<void> {
    const codigo = codigoDeActivacion(texto);
    if (codigo === null || codigo === rechazado.current) return;
    if (!(await activar(codigo))) await dormir(PAUSA_REINTENTO_MS);
  }

  return { enviando, mensaje, activar, leerQr };
}

/** Lo que acompaña a la cámara en una tablet sin activar. */
export function FormularioActivacion({
  conCamara,
  enviando,
  mensaje,
  activar,
}: Readonly<{
  conCamara: boolean;
  enviando: boolean;
  mensaje: string | null;
  activar: (codigo: string) => Promise<boolean>;
}>) {
  const [codigo, setCodigo] = useState('');

  function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (codigo.trim() !== '') void activar(codigo);
  }

  return (
    <div className="flex w-full max-w-md flex-col items-center gap-4">
      {conCamara && <p className="text-2xl font-semibold">Muestra aquí el QR de activación</p>}
      <form
        onSubmit={enviar}
        className="flex w-full flex-col gap-3 rounded-tarjeta bg-white p-4 text-left"
      >
        <Entrada
          etiqueta="Código de activación"
          value={codigo}
          maxLength={LARGO_MAXIMO_CAMPO}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          className="text-center font-mono text-2xl tracking-widest uppercase"
          onChange={(e) => {
            setCodigo(e.target.value);
          }}
        />
        <Boton type="submit" cargando={enviando}>
          Activar
        </Boton>
      </form>
      {mensaje !== null && (
        <output className="block rounded-control bg-estado-moroso px-4 py-3 text-xl font-semibold">
          {mensaje}
        </output>
      )}
      <p className="text-base">Se crea en COREXA → Asistencia → Tablets y códigos.</p>
      <p className="text-xl font-semibold">Si eres socio, acércate a recepción.</p>
    </div>
  );
}
