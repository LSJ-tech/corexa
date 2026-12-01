'use client';

import { hoyEnChile, type FechaISO } from '@corexa/shared';
import { useEffect, useState } from 'react';

/** Hoy en Chile, al día aunque la pantalla quede abierta pasada la medianoche. */
export function useHoy(): FechaISO {
  const [hoy, setHoy] = useState(() => hoyEnChile());
  useEffect(() => {
    const reloj = setInterval(() => {
      setHoy(hoyEnChile());
    }, 30_000);
    return () => {
      clearInterval(reloj);
    };
  }, []);
  return hoy;
}
