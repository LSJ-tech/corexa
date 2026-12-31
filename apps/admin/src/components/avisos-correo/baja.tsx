'use client';

import { esquemaAvisosCorreo } from '@corexa/shared';
import { useEffect, useRef, useState } from 'react';
import { PaginaPublica } from '@/components/pagina-publica';
import { Boton } from '@/components/ui/boton';
import { ErrorApi, pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

const TEXTO_NO_DISPONIBLE =
  'Este enlace no está disponible. Pide en recepción que dejen de enviarte correos.';
const TEXTO_ERROR = 'Ocurrió un error inesperado. Intenta nuevamente.';

/** El botón desaparece al terminar: el foco pasa a la confirmación. */
function Listo() {
  const mensaje = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    mensaje.current?.focus();
  }, []);
  return (
    <output className="flex flex-col gap-4">
      <p ref={mensaje} tabIndex={-1} className="text-lg font-semibold text-text-titulo">
        Listo. No te enviaremos más correos de avisos.
      </p>
      <p className="text-text-strong">Si cambias de opinión, pídelo en recepción.</p>
    </output>
  );
}

/** Solo el toque del socio da de baja: abrir el enlace no cambia nada. */
function Confirmar({ ruta }: Readonly<{ ruta: string }>) {
  const [enviando, setEnviando] = useState(false);
  const [listo, setListo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function darDeBaja() {
    setEnviando(true);
    setError(null);
    try {
      await pedir(ruta, { metodo: 'POST' });
      setListo(true);
    } catch (error_) {
      // Otro tipo de error traería un detalle técnico: al socio no se le muestra.
      setError(error_ instanceof ErrorApi ? error_.message : TEXTO_ERROR);
    }
    setEnviando(false);
  }

  if (listo) return <Listo />;
  return (
    <>
      <p className="text-text-strong">
        Si no quieres recibir más correos sobre tu plan y tus pagos, toca el botón.
      </p>
      {error !== null && (
        <p role="alert" className="font-semibold text-text-titulo">
          {error}
        </p>
      )}
      <Boton cargando={enviando} onClick={() => void darDeBaja()}>
        No recibir más avisos
      </Boton>
    </>
  );
}

/** Dejar de recibir correos (diseño 2026-12-28, §2): sin sesión y sin datos del socio. */
export function BajaCorreo({ codigo }: Readonly<{ codigo: string }>) {
  const ruta = `/v1/avisos-correo/${encodeURIComponent(codigo)}`;
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(ruta, { esquema: esquemaAvisosCorreo }),
    codigo,
  );
  const gimnasio = datos?.gimnasio ?? null;

  return (
    <PaginaPublica
      titulo={gimnasio === null ? 'Avisos por correo' : `Avisos de ${gimnasio}`}
      centrado
    >
      {cargando && <p aria-busy="true">Cargando…</p>}
      {error !== null && (
        <>
          <p role="alert" className="font-semibold text-text-titulo">
            {error.message}
          </p>
          <Boton variante="secundario" onClick={recargar}>
            Reintentar
          </Boton>
        </>
      )}
      {datos !== null && gimnasio === null && (
        <output className="block text-lg font-semibold text-text-titulo">
          {TEXTO_NO_DISPONIBLE}
        </output>
      )}
      {gimnasio !== null && <Confirmar ruta={`${ruta}/baja`} />}
    </PaginaPublica>
  );
}
