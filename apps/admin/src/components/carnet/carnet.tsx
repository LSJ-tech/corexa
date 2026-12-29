'use client';

import { esquemaCarnet, formatearFecha, type Carnet, type FechaISO } from '@corexa/shared';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { PaginaPublica } from '@/components/pagina-publica';
import { ImagenQr } from '@/components/socios/qr';
import { Boton, clasesBoton } from '@/components/ui/boton';
import { ErrorApi, pedir } from '@/lib/api';
import { urlIconoCarnet } from '@/lib/icono-carnet';
import { esApple } from '@/lib/instalacion';
import { InstalarCarnet } from './instalar-carnet';

const TEXTO_NO_DISPONIBLE = 'Este carnet no está disponible. Pide uno nuevo en recepción.';
const TEXTO_ERROR = 'Ocurrió un error inesperado. Intenta nuevamente.';
const TEXTO_RECEPCION = 'Pasa por recepción';
const NOMBRE_IMAGEN = 'mi-carnet.png';

type Plan = Extract<Carnet, { tipo: 'carnet' }>['plan'];

function textoDelPlan(plan: Plan): string {
  if (plan === null) return TEXTO_RECEPCION;
  const fecha = formatearFecha(plan.vencimiento as FechaISO);
  return plan.estado === 'vigente' ? `Tu plan vence el ${fecha}` : `Tu plan venció el ${fecha}`;
}

function descargar(url: string): void {
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = NOMBRE_IMAGEN;
  enlace.click();
}

/**
 * El QR como PNG con margen blanco. En iPhone y iPad la descarga puede fallar: si el navegador
 * comparte archivos, se usa su hoja de compartir, desde donde se guarda en Fotos.
 */
async function guardarImagen(contenido: string): Promise<void> {
  const url = await QRCode.toDataURL(contenido, {
    width: 1024,
    margin: 4,
    errorCorrectionLevel: 'M',
  });
  if (esApple() && 'canShare' in navigator) {
    const imagen = await (await fetch(url)).blob();
    const files = [new File([imagen], NOMBRE_IMAGEN, { type: 'image/png' })];
    if (navigator.canShare({ files })) {
      try {
        await navigator.share({ files });
        return;
      } catch (error) {
        // Cerrar la hoja sin elegir nada no es un error.
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
  }
  descargar(url);
}

/**
 * El carnet vive solo en la memoria de la página: nada se guarda en el celular. Al volver a ella
 * se pide de nuevo sin borrar lo que se ve; si falla, queda el QR que ya estaba.
 */
function useCarnet(codigo: string) {
  const [carnet, setCarnet] = useState<Carnet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    let ultimo = 0;
    const cargar = () => {
      // Solo vale la respuesta del último pedido.
      const turno = ++ultimo;
      pedir(`/v1/carnet/${encodeURIComponent(codigo)}`, { esquema: esquemaCarnet }).then(
        (nuevo) => {
          if (turno === ultimo) setCarnet(nuevo);
        },
        (error_: unknown) => {
          if (turno === ultimo)
            // Otro tipo de error traería un detalle técnico: al socio no se le muestra.
            setError(error_ instanceof ErrorApi ? error_.message : TEXTO_ERROR);
        },
      );
    };
    const alVolver = () => {
      if (document.visibilityState === 'visible') cargar();
    };
    cargar();
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      ultimo = -1;
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [codigo, intento]);

  const reintentar = () => {
    setError(null);
    setIntento((n) => n + 1);
  };
  return { carnet, error: carnet === null ? error : null, reintentar };
}

function Contenido({ carnet }: Readonly<{ carnet: Carnet }>) {
  if (carnet.tipo === 'no_disponible')
    return <output className="block text-lg font-semibold">{TEXTO_NO_DISPONIBLE}</output>;

  const saludo = <p className="text-lg">Hola, {carnet.nombre}</p>;
  if (carnet.tipo === 'recepcion')
    return (
      <>
        {saludo}
        <output className="block text-lg font-semibold text-text-titulo">{TEXTO_RECEPCION}</output>
      </>
    );

  return (
    <>
      {saludo}
      <div className="flex flex-col items-center gap-1">
        {/* Grande y sobre blanco: es lo que lee la tablet de la entrada. */}
        <ImagenQr contenido={carnet.contenido} className="w-full max-w-72" />
        <p className="text-sm text-text-muted">Muéstralo en la entrada</p>
      </div>
      <p className="font-semibold text-text-titulo">{textoDelPlan(carnet.plan)}</p>
      {carnet.pagar !== null && (
        <a href={carnet.pagar} className={clasesBoton('primario')}>
          Pagar
        </a>
      )}
      <Boton variante="secundario" onClick={() => void guardarImagen(carnet.contenido)}>
        Guardar imagen
      </Boton>
      <InstalarCarnet />
    </>
  );
}

/** Mi carnet (diseño 2026-12-25): lo que ve el socio en su celular, sin sesión. */
export function CarnetSocio({ codigo }: Readonly<{ codigo: string }>) {
  const { carnet, error, reintentar } = useCarnet(codigo);
  const datos = carnet !== null && carnet.tipo !== 'no_disponible' ? carnet : null;

  return (
    <PaginaPublica
      titulo={datos?.gimnasio ?? 'Mi carnet'}
      imagen={datos?.conLogo ? urlIconoCarnet(codigo, 192) : undefined}
      centrado
    >
      {carnet !== null && <Contenido carnet={carnet} />}
      {carnet === null && error === null && <p aria-busy="true">Cargando…</p>}
      {error !== null && (
        <>
          <p role="alert" className="font-semibold text-text-titulo">
            {error}
          </p>
          <Boton variante="secundario" onClick={reintentar}>
            Reintentar
          </Boton>
        </>
      )}
    </PaginaPublica>
  );
}
