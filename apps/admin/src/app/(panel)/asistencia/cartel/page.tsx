'use client';

import { esquemaCartelActual } from '@corexa/shared';
import Link from 'next/link';
import { useEffect } from 'react';
import { enlaceDelCartel } from '@/components/asistencia/cartel';
import { ImagenQr } from '@/components/socios/qr';
import { Boton } from '@/components/ui/boton';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

/** El cartel de la entrada, listo para imprimir en una hoja. */
export default function ImprimirCartel() {
  const { usuario } = useSesion();
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/asistencia/carteles', { esquema: esquemaCartelActual }),
    'cartel-imprimir',
  );

  useEffect(() => {
    document.title = 'Cartel de entrada · COREXA Gym';
  }, []);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3 print:hidden">
        <Link href="/asistencia?vista=tablets" className="text-sm font-medium text-brand-primary">
          ← Volver a asistencia
        </Link>
        <Boton
          onClick={() => {
            window.print();
          }}
        >
          Imprimir
        </Boton>
      </div>
      {cargando && <Esqueleto filas={3} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && datos.cartel === null && <EstadoVacio titulo="No hay un cartel activo" />}
      {datos?.cartel !== null && datos?.cartel !== undefined && (
        <div className="mx-auto flex max-w-md flex-col items-center gap-5 rounded-tarjeta border border-borde bg-white p-8 text-center print:border-0">
          <p className="font-display text-3xl font-bold text-text-titulo">
            {usuario?.gimnasio?.nombre}
          </p>
          <p className="text-xl font-semibold text-text-titulo">Marca tu ingreso aquí</p>
          <ImagenQr contenido={enlaceDelCartel(datos.cartel.codigo)} className="w-80 max-w-full" />
          <p className="text-lg">Escanea con la cámara de tu celular y escribe tu RUT.</p>
          <p className="text-sm text-text-muted">COREXA Gym</p>
        </div>
      )}
    </>
  );
}
