'use client';

import { esquemaTotalCobrosPorRevisar, type TotalCobrosPorRevisar } from '@corexa/shared';
import { useEffect, useState } from 'react';
import { pedir } from './api';

/** Cada cuánto se vuelve a preguntar si hay cobros por revisar mientras el panel está abierto. */
const CADA_MS = 60_000;

const SIN_ENTRADA: TotalCobrosPorRevisar = { total: 0, visible: false };

/**
 * Cuántos cobros en línea hay que revisar y si el menú muestra la entrada. Se consulta al cargar,
 * al cambiar de pantalla, cada 60 segundos y al volver a la pestaña. Si falla, queda lo último
 * que se supo, para que la entrada no desaparezca por un corte de conexión.
 */
export function useTotalCobros(activo: boolean, ruta: string): TotalCobrosPorRevisar {
  const [estado, setEstado] = useState(SIN_ENTRADA);
  useEffect(() => {
    if (!activo) return;
    let vigente = true;
    const consultar = () => {
      pedir('/v1/cobro-en-linea/cobros/total-por-revisar', {
        esquema: esquemaTotalCobrosPorRevisar,
      })
        .then((respuesta) => {
          if (vigente) setEstado(respuesta);
        })
        .catch(() => undefined);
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
  return activo ? estado : SIN_ENTRADA;
}
