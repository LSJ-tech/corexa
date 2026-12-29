import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { crearLector } from './lector';

const PAUSA_LECTURA_MS = 250;

export const dormir = (ms: number) => new Promise((listo) => setTimeout(listo, ms));

/**
 * Prende la cámara y entrega cada QR que ve. Espera a que `alLeer` termine antes de seguir:
 * hay una sola lectura a la vez.
 */
export function useCamara(alLeer: (texto: string) => Promise<void>) {
  const video = useRef<HTMLVideoElement>(null);
  /** `null` mientras se prende. */
  const [hayCamara, setHayCamara] = useState<boolean | null>(null);
  const atender = useEffectEvent(alLeer);

  useEffect(() => {
    let activa = true;
    let camara: MediaStream | null = null;
    const apagar = () => {
      camara?.getTracks().forEach((pista) => {
        pista.stop();
      });
    };

    async function leerSinParar(leer: Awaited<ReturnType<typeof crearLector>>): Promise<void> {
      const elemento = video.current;
      if (!activa || elemento === null) return;
      // Un cuadro ilegible no detiene la lectura.
      const texto = await leer(elemento).catch(() => null);
      if (texto !== null) await atender(texto);
      await dormir(PAUSA_LECTURA_MS);
      return leerSinParar(leer);
    }

    async function iniciar() {
      try {
        camara = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
        const elemento = video.current;
        if (!activa || elemento === null) {
          apagar();
          return;
        }
        elemento.srcObject = camara;
        await elemento.play();
        const leer = await crearLector();
        setHayCamara(true);
        await leerSinParar(leer);
      } catch {
        if (activa) setHayCamara(false);
      }
    }

    void iniciar();
    return () => {
      activa = false;
      apagar();
    };
  }, []);

  return { video, hayCamara };
}
