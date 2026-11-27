'use client';

import { useCallback, useEffect, useState } from 'react';
import { ErrorApi } from './api';

interface ResultadoConsulta<T> {
  datos: T | null;
  error: ErrorApi | null;
  cargando: boolean;
  recargar: () => void;
}

interface Respuesta<T> {
  clave: string;
  datos: T | null;
  error: ErrorApi | null;
}

/** Carga datos de la API con estados de carga y error. Se vuelve a ejecutar si cambia `clave`. */
export function useConsulta<T>(cargar: () => Promise<T>, clave: string): ResultadoConsulta<T> {
  const [version, setVersion] = useState(0);
  const [respuesta, setRespuesta] = useState<Respuesta<T> | null>(null);
  const claveActual = `${clave}#${String(version)}`;

  useEffect(() => {
    let vigente = true;
    cargar()
      .then((datos) => {
        if (vigente) setRespuesta({ clave: claveActual, datos, error: null });
      })
      .catch((error_: unknown) => {
        if (!vigente) return;
        setRespuesta({
          clave: claveActual,
          datos: null,
          error:
            error_ instanceof ErrorApi
              ? error_
              : new ErrorApi(0, 'ERROR', 'Ocurrió un error inesperado. Intenta nuevamente.'),
        });
      });
    return () => {
      vigente = false;
    };
    // `cargar` cambia en cada render; la consulta depende solo de la clave y la versión.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveActual]);

  const recargar = useCallback(() => {
    setVersion((v) => v + 1);
  }, []);

  const vigente = respuesta !== null && respuesta.clave === claveActual ? respuesta : null;
  return {
    datos: vigente?.datos ?? null,
    error: vigente?.error ?? null,
    cargando: vigente === null,
    recargar,
  };
}
