'use client';

import { PREFIJO_QR, type RespuestaTablet } from '@corexa/shared';
import { useEffect, useRef, useState } from 'react';
import { gimnasioDeLaTablet, registrarLectura, TabletDesactivada } from '@/components/tablet/api';
import { crearLector } from '@/components/tablet/lector';

/** Cuánto se muestra el resultado antes de volver a leer. */
const PAUSA_RESULTADO_MS = 4000;
const PAUSA_LECTURA_MS = 250;

type Estado =
  | { tipo: 'cargando' }
  | { tipo: 'desactivada' }
  | { tipo: 'sin_camara' }
  | { tipo: 'sin_conexion' }
  | { tipo: 'listo' }
  | { tipo: 'resultado'; respuesta: RespuestaTablet };

const COLORES: Record<RespuestaTablet['tono'], string> = {
  verde: 'bg-estado-al-dia text-white',
  ambar: 'bg-estado-por-vencer-fondo text-estado-por-vencer',
  gris: 'bg-estado-neutro text-white',
};

const MENSAJES: Record<'cargando' | 'desactivada' | 'sin_camara' | 'sin_conexion', string> = {
  cargando: 'Preparando la cámara…',
  desactivada: 'Esta tablet fue desactivada. Pide al administrador que la active de nuevo.',
  sin_camara:
    'No pudimos usar la cámara. Permite el acceso en los ajustes del navegador y recarga la página.',
  sin_conexion: 'Sin conexión, intenta en un momento.',
};

const dormir = (ms: number) => new Promise((listo) => setTimeout(listo, ms));

/** Pantalla de la entrada: muestra la cámara, lee el QR y responde al socio. */
export default function PaginaTablet() {
  const video = useRef<HTMLVideoElement>(null);
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' });
  const [gimnasio, setGimnasio] = useState('');

  useEffect(() => {
    document.title = 'Ingreso · COREXA Gym';
    let activa = true;
    let camara: MediaStream | null = null;

    async function atender(codigo: string): Promise<boolean> {
      try {
        const respuesta = await registrarLectura(codigo);
        setEstado({ tipo: 'resultado', respuesta });
      } catch (error) {
        if (error instanceof TabletDesactivada) {
          setEstado({ tipo: 'desactivada' });
          return false;
        }
        setEstado({ tipo: 'sin_conexion' });
      }
      await dormir(PAUSA_RESULTADO_MS);
      if (activa) setEstado({ tipo: 'listo' });
      return true;
    }

    async function leerSinParar(leer: Awaited<ReturnType<typeof crearLector>>): Promise<void> {
      const elemento = video.current;
      if (!activa || elemento === null) return;
      // Un cuadro ilegible no detiene la lectura.
      const texto = await leer(elemento).catch(() => null);
      if (texto?.startsWith(PREFIJO_QR) === true) {
        if (!(await atender(texto))) return;
      } else {
        await dormir(PAUSA_LECTURA_MS);
      }
      return leerSinParar(leer);
    }

    async function iniciar() {
      try {
        setGimnasio(await gimnasioDeLaTablet());
      } catch (error) {
        setEstado({ tipo: error instanceof TabletDesactivada ? 'desactivada' : 'sin_conexion' });
        if (!(error instanceof TabletDesactivada)) {
          await dormir(PAUSA_RESULTADO_MS);
          if (activa) await iniciar();
        }
        return;
      }
      try {
        camara = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
        const elemento = video.current;
        if (!activa || elemento === null) return;
        elemento.srcObject = camara;
        await elemento.play();
        const leer = await crearLector();
        setEstado({ tipo: 'listo' });
        await leerSinParar(leer);
      } catch {
        if (activa) setEstado({ tipo: 'sin_camara' });
      }
    }

    void iniciar();
    return () => {
      activa = false;
      camara?.getTracks().forEach((pista) => {
        pista.stop();
      });
    };
  }, []);

  const leyendo = estado.tipo === 'listo' || estado.tipo === 'resultado';
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-brand-deep p-6 text-center text-white">
      <p className="font-display text-2xl font-bold">{gimnasio || 'COREXA Gym'}</p>
      <div className={`relative w-full max-w-xl ${leyendo ? '' : 'hidden'}`}>
        {/* Espejada, como un espejo: así es fácil apuntar el código. */}
        <video
          ref={video}
          muted
          playsInline
          aria-label="Cámara de la entrada"
          className="w-full -scale-x-100 rounded-tarjeta bg-black"
        />
        {estado.tipo === 'resultado' && (
          <div
            className={`absolute inset-0 flex items-center justify-center rounded-tarjeta p-6 ${COLORES[estado.respuesta.tono]}`}
          >
            <p role="status" className="text-3xl font-bold sm:text-4xl">
              {estado.respuesta.mensaje}
            </p>
          </div>
        )}
      </div>
      {estado.tipo === 'listo' && (
        <p className="text-2xl font-semibold">Muestra tu código QR a la cámara</p>
      )}
      {estado.tipo !== 'listo' && estado.tipo !== 'resultado' && (
        <p role="status" className="max-w-md text-2xl font-semibold">
          {MENSAJES[estado.tipo]}
        </p>
      )}
    </main>
  );
}
