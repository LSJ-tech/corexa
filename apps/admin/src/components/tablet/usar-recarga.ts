import { tocaRecargar } from '@corexa/shared';
import { useEffect, useEffectEvent, type RefObject } from 'react';
import { alVolverALaVista } from './al-volver';
import { gimnasioDeLaTablet } from './api';

const PAUSA_REVISION_MS = 10 * 60_000;

/**
 * Que la página nueva pueda funcionar sola: la cámara sin volver a preguntar, y la API y el panel
 * respondiendo.
 */
async function sePuedeRecargar(): Promise<boolean> {
  try {
    const permiso = await navigator.permissions.query({ name: 'camera' });
    if (permiso.state !== 'granted') return false;
    await gimnasioDeLaTablet();
    const pagina = await fetch('/tablet', { cache: 'no-store' });
    return pagina.ok;
  } catch {
    return false;
  }
}

/** Recarga la tablet activada para que tome lo publicado, solo cuando nadie la está usando. */
export function useRecarga(activada: boolean, leyendo: RefObject<boolean>) {
  const estaLibre = useEffectEvent(() => activada && !leyendo.current);

  useEffect(() => {
    const cargadaEn = new Date();
    let activa = true;
    let revisando = false;
    /** Volvió a la vista, tocaba recargar y no se pudo: el Wi-Fi tarda en reconectar. */
    let volvioPendiente = false;

    async function revisar(volvioAhora: boolean) {
      const volvio = volvioAhora || volvioPendiente;
      if (!tocaRecargar({ cargadaEn, ahora: new Date(), volvio })) return;
      volvioPendiente = volvio;
      if (revisando || !estaLibre()) return;
      revisando = true;
      const puede = await sePuedeRecargar();
      revisando = false;
      // Las comprobaciones demoran: alguien pudo acercarse mientras tanto.
      if (activa && puede && estaLibre()) window.location.reload();
    }

    const reloj = setInterval(() => void revisar(false), PAUSA_REVISION_MS);
    const dejar = alVolverALaVista(() => void revisar(true));
    return () => {
      activa = false;
      clearInterval(reloj);
      dejar();
    };
  }, []);
}
