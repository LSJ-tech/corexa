import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { alVolverALaVista } from './al-volver';
import { crearLector } from './lector';

const PAUSA_LECTURA_MS = 250;
/** Antes de volver a pedir una cámara que falló por algo pasajero, como estar ocupada. */
const PAUSA_REINTENTO_MS = 10_000;

export const dormir = (ms: number) => new Promise((listo) => setTimeout(listo, ms));

/** Sin permiso no se insiste: el navegador volvería a preguntar una y otra vez. */
const faltaPermiso = (error: unknown) =>
  error instanceof DOMException && error.name === 'NotAllowedError';

/**
 * Prende la cámara y entrega cada QR que ve. Espera a que `alLeer` termine antes de seguir:
 * hay una sola lectura a la vez. Si el equipo cortó la señal (al apagar la pantalla), la prende
 * de nuevo al volver, sin abrir otra lectura.
 */
export function useCamara(alLeer: (texto: string) => Promise<void>) {
  const video = useRef<HTMLVideoElement>(null);
  /** `null` mientras se prende. */
  const [hayCamara, setHayCamara] = useState<boolean | null>(null);
  const atender = useEffectEvent(alLeer);

  useEffect(() => {
    let activa = true;
    let camara: MediaStream | null = null;
    let prendiendo = false;
    let leer: Awaited<ReturnType<typeof crearLector>> | null = null;
    const apagar = () => {
      camara?.getTracks().forEach((pista) => {
        pista.stop();
      });
      camara = null;
    };

    async function leerSinParar(): Promise<void> {
      const elemento = video.current;
      if (!activa || leer === null || elemento === null) return;
      // Un cuadro ilegible no detiene la lectura.
      const texto = await leer(elemento).catch(() => null);
      if (texto !== null) await atender(texto);
      // Sin esperar a la siguiente: encadenadas, en días de uso se acumularían en la memoria.
      setTimeout(() => void leerSinParar(), PAUSA_LECTURA_MS);
    }

    /** Pone en el video una señal nueva; la anterior se cierra antes. */
    async function prender() {
      prendiendo = true;
      apagar();
      try {
        camara = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
        const elemento = video.current;
        if (!activa || elemento === null) {
          apagar();
          return;
        }
        elemento.srcObject = camara;
        await elemento.play();
        if (leer === null) {
          leer = await crearLector();
          void leerSinParar();
        }
        setHayCamara(true);
      } catch (error) {
        apagar();
        if (!activa) return;
        setHayCamara(false);
        if (!faltaPermiso(error)) setTimeout(revisar, PAUSA_REINTENTO_MS);
      } finally {
        prendiendo = false;
      }
    }

    function revisar() {
      if (!activa || prendiendo || document.visibilityState !== 'visible') return;
      // Sin señal (no se pudo usar) también se vuelve a intentar.
      const cortada =
        camara?.getTracks().some((pista) => pista.readyState === 'ended' || pista.muted) ?? true;
      if (cortada) void prender();
      else if (video.current?.paused === true) void video.current.play().catch(() => null);
    }

    void prender();
    const dejar = alVolverALaVista(revisar);
    return () => {
      activa = false;
      dejar();
      apagar();
    };
  }, []);

  return { video, hayCamara };
}
