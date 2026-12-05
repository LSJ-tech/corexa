'use client';

import { esquemaTotalSolicitudes } from '@corexa/shared';
import { useEffect, useState } from 'react';
import { pedir } from './api';

/** Cada cuánto se vuelve a preguntar si hay algo por aprobar mientras el panel está abierto. */
const CADA_MS = 30_000;

/**
 * Cuántas solicitudes esperan al administrador, para el menú. Se consulta al cargar, al cambiar de
 * pantalla, cada 30 segundos y al volver a la pestaña; si falla, el menú queda sin número.
 */
export function useTotalSolicitudes(activo: boolean, ruta: string): number {
  const [total, setTotal] = useState(0);
  useEffect(() => {
    if (!activo) return;
    let vigente = true;
    const consultar = () => {
      pedir('/v1/solicitudes/pendientes/total', { esquema: esquemaTotalSolicitudes })
        .then((respuesta) => {
          if (vigente) setTotal(respuesta.total);
        })
        .catch(() => {
          if (vigente) setTotal(0);
        });
    };
    const alVolver = () => {
      if (document.visibilityState === 'visible') consultar();
    };
    consultar();
    const reloj = setInterval(consultar, CADA_MS);
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      vigente = false;
      clearInterval(reloj);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [activo, ruta]);
  return activo ? total : 0;
}
