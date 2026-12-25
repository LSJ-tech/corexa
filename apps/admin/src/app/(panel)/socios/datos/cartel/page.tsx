'use client';

import { esquemaCodigoDatosActual } from '@corexa/shared';
import Link from 'next/link';
import { useEffect } from 'react';
import { enlaceDeDatos } from '@/components/datos-socio/codigo';
import { ImagenQr } from '@/components/socios/qr';
import { Boton } from '@/components/ui/boton';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

/** El cartel para actualizar datos, listo para imprimir en una hoja. */
export default function ImprimirCartelDeDatos() {
  const { usuario } = useSesion();
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/datos-socio/codigo', { esquema: esquemaCodigoDatosActual }),
    'codigo-datos-imprimir',
  );

  useEffect(() => {
    document.title = 'Cartel para actualizar datos · Corexa Gym';
  }, []);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3 print:hidden">
        <Link href="/socios/datos" className="text-sm font-medium text-brand-primary">
          ← Volver a datos por aprobar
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
      {datos !== null && datos.codigo === null && <EstadoVacio titulo="No hay un QR activo" />}
      {datos?.codigo !== null && datos?.codigo !== undefined && (
        <div className="mx-auto flex max-w-md flex-col items-center gap-5 rounded-tarjeta border border-borde bg-white p-8 text-center print:border-0">
          <p className="font-display text-3xl font-bold text-text-titulo">
            {usuario?.gimnasio?.nombre}
          </p>
          <p className="text-xl font-semibold text-text-titulo">Actualiza tus datos</p>
          <ImagenQr contenido={enlaceDeDatos(datos.codigo.codigo)} className="w-80 max-w-full" />
          <p className="text-lg">Escanea con la cámara de tu celular y escribe tus datos.</p>
          <p className="text-sm text-text-muted">Corexa Gym</p>
        </div>
      )}
    </>
  );
}
