'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton, clasesBoton } from '@/components/ui/boton';
import { Selector } from '@/components/ui/campo';
import { descargar, ErrorApi } from '@/lib/api';
import { guardarArchivo } from '@/lib/formato-asistencia';
import { direccionDeMes, textoMes } from './mes';

/** Flecha a otro mes; en los extremos no hay mes al que ir y queda apagada, sin enlace. */
function Flecha({
  etiqueta,
  signo,
  destino,
}: Readonly<{ etiqueta: string; signo: string; destino: string | null }>) {
  const dibujo = (
    <span aria-hidden="true" className="text-xl leading-none">
      {signo}
    </span>
  );
  if (destino === null) {
    return (
      <span className={clasesBoton('secundario', 'w-11 shrink-0 cursor-not-allowed opacity-40')}>
        {dibujo}
      </span>
    );
  }
  return (
    <Link
      href={destino}
      scroll={false}
      aria-label={etiqueta}
      className={clasesBoton('secundario', 'w-11 shrink-0')}
    >
      {dibujo}
    </Link>
  );
}

function Descarga({ mes }: Readonly<{ mes: string }>) {
  const { avisar } = useAvisos();
  const [descargando, setDescargando] = useState(false);

  async function exportar() {
    setDescargando(true);
    try {
      guardarArchivo(
        await descargar(`/v1/exportaciones/informe?mes=${mes}`),
        `informe-${mes}.xlsx`,
      );
    } catch (error_) {
      avisar(
        error_ instanceof ErrorApi ? error_.message : 'No se pudo descargar el archivo.',
        'error',
      );
    } finally {
      setDescargando(false);
    }
  }

  return (
    <Boton cargando={descargando} onClick={() => void exportar()}>
      Descargar informe
    </Boton>
  );
}

/** Elegir el mes (flechas o lista) y descargar su informe en Excel. */
export function Controles({ mes, meses }: Readonly<{ mes: string; meses: string[] }>) {
  const router = useRouter();
  const actual = meses[0] ?? '';
  // La lista va del mes en curso al más antiguo.
  const posicion = meses.indexOf(mes);
  const anterior = meses[posicion + 1];
  const siguiente = meses[posicion - 1];

  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:items-end xl:flex-row xl:items-center">
      <div className="flex gap-2">
        <Flecha
          etiqueta="Mes anterior"
          signo="‹"
          destino={anterior === undefined ? null : direccionDeMes(anterior, actual)}
        />
        <div className="min-w-0 flex-1 sm:w-72 sm:flex-none">
          <Selector
            etiqueta="Mes"
            etiquetaOculta
            value={mes}
            onChange={(e) => {
              router.push(direccionDeMes(e.target.value, actual), { scroll: false });
            }}
          >
            {meses.map((opcion) => (
              <option key={opcion} value={opcion}>
                {opcion === actual ? `${textoMes(opcion)} (en curso)` : textoMes(opcion)}
              </option>
            ))}
          </Selector>
        </div>
        <Flecha
          etiqueta="Mes siguiente"
          signo="›"
          destino={siguiente === undefined ? null : direccionDeMes(siguiente, actual)}
        />
      </div>
      <Descarga mes={mes} />
    </div>
  );
}
