'use client';

import { esquemaEstadoWhatsapp, type EstadoWhatsapp } from '@corexa/shared';
import { useCallback, useEffect, useState } from 'react';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

/** Cada cuánto se pregunta si la prueba llegó, y cuántas veces (unos 3 minutos). */
const CADA_MS = 5_000;
const MAXIMO_PREGUNTAS = 36;

const leer = () => pedir('/v1/whatsapp/estado', { esquema: esquemaEstadoWhatsapp });

/** El estado, que cambia con lo que responde cada acción sin volver a mostrar la carga. */
export function useEstadoWhatsapp() {
  const consulta = useConsulta(leer, 'whatsapp');
  const [reciente, setReciente] = useState<EstadoWhatsapp | null>(null);
  const releer = useCallback(async () => {
    setReciente(await leer());
  }, []);
  return {
    estado: reciente ?? consulta.datos,
    error: consulta.error,
    reintentar: consulta.recargar,
    fijar: setReciente,
    releer,
  };
}

/**
 * Mientras la prueba está enviada vuelve a preguntar, solo con la página a la vista. `ronda`
 * cambia con cada envío. Devuelve `true` cuando ya se dejó de preguntar sin que llegara.
 */
export function useSeguirPrueba(
  esperando: boolean,
  ronda: number,
  releer: () => Promise<void>,
): boolean {
  const [rondaAgotada, setRondaAgotada] = useState<number | null>(null);

  useEffect(() => {
    if (!esperando) return;
    let preguntas = 0;
    const reloj = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      preguntas += 1;
      if (preguntas >= MAXIMO_PREGUNTAS) {
        clearInterval(reloj);
        setRondaAgotada(ronda);
      }
      releer().catch(() => {
        // Una pregunta que falla no se muestra: se vuelve a intentar en la siguiente.
      });
    }, CADA_MS);
    return () => {
      clearInterval(reloj);
    };
  }, [esperando, ronda, releer]);

  return esperando && rondaAgotada === ronda;
}
