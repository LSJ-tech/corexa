'use client';

import { esquemaCodigoDatosActual, type CodigoDatos } from '@corexa/shared';
import Link from 'next/link';
import { useState } from 'react';
import { ImagenQr } from '@/components/socios/qr';
import { useAvisos } from '@/components/ui/avisos';
import { Boton, clasesBoton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

/** La dirección que lleva el QR: la del propio panel. Solo se usa en el navegador. */
export const enlaceDeDatos = (codigo: string) => `${window.location.origin}/mis-datos/${codigo}`;

type Cambio = 'cambiar' | 'desactivar';

const DIALOGOS = {
  cambiar: {
    titulo: '¿Cambiar el QR?',
    texto:
      'El QR impreso dejará de servir. El enlace que compartiste tampoco: tendrás que imprimir el cartel nuevo.',
    boton: 'Cambiar QR',
    ruta: '/v1/datos-socio/codigo',
  },
  desactivar: {
    titulo: '¿Desactivar el QR?',
    texto: 'El QR impreso dejará de servir. Nadie podrá enviar sus datos hasta que crees otro.',
    boton: 'Desactivar QR',
    ruta: '/v1/datos-socio/codigo/desactivar',
  },
} as const;

function Vigente({
  codigo,
  alPedir,
}: Readonly<{ codigo: CodigoDatos; alPedir: (cambio: Cambio) => void }>) {
  const { avisar } = useAvisos();
  const enlace = enlaceDeDatos(codigo.codigo);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(enlace);
      avisar('Enlace copiado.');
    } catch {
      avisar(`No pudimos copiar el enlace. Cópialo a mano: ${enlace}`, 'error');
    }
  }

  return (
    <div className="flex flex-col items-start gap-4 sm:flex-row sm:gap-6">
      <ImagenQr contenido={enlace} className="w-40" />
      <div className="flex flex-col items-start gap-3">
        <div className="flex flex-wrap gap-2">
          <Boton variante="secundario" onClick={() => void copiar()}>
            Copiar enlace
          </Boton>
          <Link href="/socios/datos/cartel" className={clasesBoton('primario')}>
            Imprimir cartel
          </Link>
        </div>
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
            Desactivar QR
          </Boton>
        </div>
      </div>
    </div>
  );
}

/** El QR (y enlace) con el que los socios envían sus datos. */
export function QrDeDatos() {
  const { avisar } = useAvisos();
  const [porConfirmar, setPorConfirmar] = useState<Cambio | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const consulta = useConsulta(
    () => pedir('/v1/datos-socio/codigo', { esquema: esquemaCodigoDatosActual }),
    'codigo-datos',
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
  const codigo = consulta.datos?.codigo;
  return (
    <Tarjeta>
      <h2 className="mb-2 text-base font-bold">QR para actualizar datos</h2>
      <p className="mb-4 text-sm text-text-strong">
        Imprímelo o comparte el enlace para que cada socio escriba sus datos desde su celular.
      </p>
      {consulta.cargando && <Esqueleto filas={2} />}
      {consulta.error !== null && (
        <ErrorCarga mensaje={consulta.error.message} reintentar={consulta.recargar} />
      )}
      {codigo === null && (
        <Boton cargando={ocupado} onClick={() => void enviar('/v1/datos-socio/codigo')}>
          Crear QR
        </Boton>
      )}
      {codigo !== null && codigo !== undefined && (
        <Vigente codigo={codigo} alPedir={setPorConfirmar} />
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
