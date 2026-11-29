'use client';

import { esquemaCartelActual, type Cartel } from '@corexa/shared';
import Link from 'next/link';
import { useState } from 'react';
import { ImagenQr } from '@/components/socios/qr';
import { useAvisos } from '@/components/ui/avisos';
import { Boton, clasesBoton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { CLASE_ENLACE_PANEL, Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

/** La dirección que lleva el QR: la del propio panel. Solo se usa en el navegador. */
export const enlaceDelCartel = (codigo: string) => `${window.location.origin}/marcar/${codigo}`;

type Cambio = 'cambiar' | 'desactivar';

const DIALOGOS = {
  cambiar: {
    titulo: '¿Cambiar el QR?',
    texto: 'El cartel impreso dejará de servir. Tendrás que imprimir el nuevo.',
    boton: 'Cambiar QR',
    ruta: '/v1/asistencia/carteles',
  },
  desactivar: {
    titulo: '¿Desactivar el cartel?',
    texto: 'Nadie podrá marcar con el cartel impreso hasta que crees otro.',
    boton: 'Desactivar cartel',
    ruta: '/v1/asistencia/carteles/desactivar',
  },
} as const;

function Vigente({
  cartel,
  alPedir,
}: Readonly<{ cartel: Cartel; alPedir: (cambio: Cambio) => void }>) {
  const enlace = enlaceDelCartel(cartel.codigo);
  return (
    <div className="flex flex-col items-start gap-4 sm:flex-row sm:gap-6">
      <ImagenQr contenido={enlace} className="w-40" />
      <div className="flex flex-col items-start gap-3">
        <a href={enlace} target="_blank" rel="noopener noreferrer" className={CLASE_ENLACE_PANEL}>
          Abrir la página del cartel
        </a>
        <Link href="/asistencia/cartel" className={clasesBoton('primario')}>
          Imprimir cartel
        </Link>
        <div className="flex flex-wrap gap-2">
          <Boton
            variante="secundario"
            onClick={() => {
              alPedir('cambiar');
            }}
          >
            Cambiar QR
          </Boton>
          <Boton
            variante="secundario"
            onClick={() => {
              alPedir('desactivar');
            }}
          >
            Desactivar cartel
          </Boton>
        </div>
      </div>
    </div>
  );
}

/** El cartel con QR para que los socios marquen con su celular. */
export function CartelDeEntrada() {
  const { avisar } = useAvisos();
  const [porConfirmar, setPorConfirmar] = useState<Cambio | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const consulta = useConsulta(
    () => pedir('/v1/asistencia/carteles', { esquema: esquemaCartelActual }),
    'cartel',
  );

  async function enviar(ruta: string) {
    setOcupado(true);
    try {
      await pedir(ruta, { metodo: 'POST' });
      consulta.recargar();
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo guardar.', 'error');
    } finally {
      setOcupado(false);
      setPorConfirmar(null);
    }
  }

  const dialogo = porConfirmar === null ? null : DIALOGOS[porConfirmar];
  const cartel = consulta.datos?.cartel;
  return (
    <Tarjeta className="lg:col-span-2">
      <h2 className="mb-2 text-base font-bold">Cartel de entrada</h2>
      <p className="mb-4 text-sm text-text-strong">
        Un QR impreso para que cada socio marque su ingreso con su celular escribiendo su RUT.
        Complementa la tablet.
      </p>
      {consulta.cargando && <Esqueleto filas={2} />}
      {consulta.error !== null && (
        <ErrorCarga mensaje={consulta.error.message} reintentar={consulta.recargar} />
      )}
      {cartel === null && (
        <Boton cargando={ocupado} onClick={() => void enviar('/v1/asistencia/carteles')}>
          Crear cartel
        </Boton>
      )}
      {cartel !== null && cartel !== undefined && (
        <Vigente cartel={cartel} alPedir={setPorConfirmar} />
      )}
      <Dialogo
        abierto={dialogo !== null}
        titulo={dialogo?.titulo ?? ''}
        bloqueado={ocupado}
        alCerrar={() => {
          setPorConfirmar(null);
        }}
      >
        {dialogo !== null && (
          <>
            <p className="mb-6 text-text-strong">{dialogo.texto}</p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Boton
                variante="secundario"
                onClick={() => {
                  setPorConfirmar(null);
                }}
              >
                Cancelar
              </Boton>
              <Boton cargando={ocupado} onClick={() => void enviar(dialogo.ruta)}>
                {dialogo.boton}
              </Boton>
            </div>
          </>
        )}
      </Dialogo>
    </Tarjeta>
  );
}
