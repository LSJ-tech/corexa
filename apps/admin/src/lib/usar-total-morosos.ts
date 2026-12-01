'use client';

import { esquemaTotalMorosos } from '@corexa/shared';
import { useEffect, useState } from 'react';
import { pedir } from './api';

/**
 * Cuántos morosos hay, para el menú. Se vuelve a pedir al cambiar de pantalla; si falla,
 * el menú queda sin número.
 */
export function useTotalMorosos(activo: boolean, ruta: string): number {
  const [total, setTotal] = useState(0);
  useEffect(() => {
    if (!activo) return;
    let vigente = true;
    pedir('/v1/morosos/total', { esquema: esquemaTotalMorosos })
      .then((respuesta) => {
        if (vigente) setTotal(respuesta.total);
      })
      .catch(() => {
        if (vigente) setTotal(0);
      });
    return () => {
      vigente = false;
    };
  }, [activo, ruta]);
  return activo ? total : 0;
}
