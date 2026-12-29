'use client';

import { PREFIJO_QR, type RespuestaTablet } from '@corexa/shared';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { FormularioActivacion, SIN_CONEXION, useActivacion } from './activar';
import { gimnasioDeLaTablet, registrarLectura, TabletDesactivada } from './api';
import { dormir, useCamara } from './usar-camara';
import { usePantallaEncendida } from './usar-pantalla-encendida';
import { useRecarga } from './usar-recarga';

/** Cuánto se muestra el resultado antes de volver a leer. */
const PAUSA_RESULTADO_MS = 4000;

type Tablet =
  | { tipo: 'cargando' }
  | { tipo: 'sin_conexion' }
  | { tipo: 'sin_activar' }
  | { tipo: 'activa'; gimnasio: string };

/** Lo que se está respondiendo a una lectura. */
type Lectura = { tipo: 'sin_conexion' } | { tipo: 'resultado'; respuesta: RespuestaTablet } | null;

const COLORES: Record<RespuestaTablet['tono'], string> = {
  verde: 'bg-estado-al-dia text-white',
  ambar: 'bg-estado-por-vencer-fondo text-estado-por-vencer',
  gris: 'bg-estado-neutro text-white',
  rojo: 'bg-estado-moroso text-white',
};

/** Lo que dice la pantalla cuando no está lista para leer; `null` si no hay nada que avisar. */
function avisoDe(tablet: Tablet, lectura: Lectura, hayCamara: boolean | null): string | null {
  if (tablet.tipo === 'sin_conexion' || lectura?.tipo === 'sin_conexion') return SIN_CONEXION;
  if (tablet.tipo === 'activa' && hayCamara === false) {
    return 'No pudimos usar la cámara. Permite el acceso en los ajustes del equipo y vuelve a esta pantalla.';
  }
  if (tablet.tipo === 'cargando' || hayCamara === null) return 'Preparando la cámara…';
  return null;
}

/** El estado de este equipo según su cookie; si no hay conexión, se vuelve a preguntar. */
function useTablet() {
  const [tablet, setTablet] = useState<Tablet>({ tipo: 'cargando' });

  useEffect(() => {
    let activa = true;
    async function consultar(): Promise<void> {
      try {
        const gimnasio = await gimnasioDeLaTablet();
        if (activa) setTablet({ tipo: 'activa', gimnasio });
      } catch (error) {
        if (error instanceof TabletDesactivada) {
          setTablet({ tipo: 'sin_activar' });
          return;
        }
        setTablet({ tipo: 'sin_conexion' });
        await dormir(PAUSA_RESULTADO_MS);
        if (activa) await consultar();
      }
    }
    void consultar();
    return () => {
      activa = false;
    };
  }, []);

  return [tablet, setTablet] as const;
}

/** La cámara y, encima, la respuesta al socio. */
function Visor({
  video,
  visible,
  compacto,
  respuesta,
}: Readonly<{
  video: RefObject<HTMLVideoElement | null>;
  visible: boolean;
  /** Más chico, para que quepa el formulario de activación. */
  compacto: boolean;
  respuesta: RespuestaTablet | null;
}>) {
  const ancho = compacto ? 'max-w-sm' : 'max-w-xl';
  return (
    <div className={`relative w-full ${ancho} ${visible ? '' : 'hidden'}`}>
      {/* Espejada, como un espejo: así es fácil apuntar el código. */}
      <video
        ref={video}
        muted
        playsInline
        aria-label="Cámara de la entrada"
        className="w-full -scale-x-100 rounded-tarjeta bg-black"
      />
      {respuesta !== null && (
        <div
          className={`absolute inset-0 flex items-center justify-center rounded-tarjeta p-6 ${COLORES[respuesta.tono]}`}
        >
          <output className="text-3xl font-bold sm:text-4xl">{respuesta.mensaje}</output>
        </div>
      )}
    </div>
  );
}

/** Pantalla de la entrada: lee con la cámara y responde al socio, o pide que la activen. */
export function PantallaIngreso() {
  const [tablet, setTablet] = useTablet();
  const [lectura, setLectura] = useState<Lectura>(null);
  const activacion = useActivacion((gimnasio) => {
    setTablet({ tipo: 'activa', gimnasio });
  });

  /** Desde que se envía una lectura hasta que su resultado sale de la pantalla. */
  const leyendo = useRef(false);

  async function registrar(codigo: string): Promise<void> {
    leyendo.current = true;
    try {
      setLectura({ tipo: 'resultado', respuesta: await registrarLectura(codigo) });
    } catch (error) {
      if (error instanceof TabletDesactivada) {
        setTablet({ tipo: 'sin_activar' });
        leyendo.current = false;
        return;
      }
      setLectura({ tipo: 'sin_conexion' });
    }
    await dormir(PAUSA_RESULTADO_MS);
    setLectura(null);
    leyendo.current = false;
  }

  // Sin activar solo sirven los QR de activación; activada, solo los de los socios.
  const { video, hayCamara } = useCamara(async (texto) => {
    if (tablet.tipo === 'sin_activar') await activacion.leerQr(texto);
    else if (tablet.tipo === 'activa' && texto.startsWith(PREFIJO_QR)) await registrar(texto);
  });

  usePantallaEncendida();
  useRecarga(tablet.tipo === 'activa', leyendo);

  const sinActivar = tablet.tipo === 'sin_activar';
  const activa = tablet.tipo === 'activa';
  const nombreGimnasio = tablet.tipo === 'activa' ? tablet.gimnasio : 'Corexa Gym';
  const aviso = sinActivar ? null : avisoDe(tablet, lectura, hayCamara);
  const conVideo =
    hayCamara === true && (sinActivar || (activa && lectura?.tipo !== 'sin_conexion'));
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-brand-deep p-6 text-center text-white sm:gap-6">
      {sinActivar ? (
        <h1 className="font-display text-3xl font-bold text-white sm:text-4xl">
          Activa esta tablet
        </h1>
      ) : (
        <p className="font-display text-2xl font-bold">{nombreGimnasio}</p>
      )}
      {/* Siempre montado: la cámara se prende una vez y sirve para activar y para leer. */}
      <Visor
        video={video}
        visible={conVideo}
        compacto={sinActivar}
        respuesta={activa && lectura?.tipo === 'resultado' ? lectura.respuesta : null}
      />
      {sinActivar && <FormularioActivacion conCamara={hayCamara === true} {...activacion} />}
      {aviso !== null && <output className="block max-w-md text-2xl font-semibold">{aviso}</output>}
      {activa && aviso === null && lectura === null && (
        <p className="text-2xl font-semibold">Muestra tu código QR a la cámara</p>
      )}
    </main>
  );
}
