'use client';

import {
  esquemaListaEnvios,
  textoFichasPorCompletar,
  textoPorAprobar,
  type ListaEnvios,
} from '@corexa/shared';
import { useState } from 'react';
import { AlertaFormulario, ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { CLASE_LISTA } from '@/components/ui/lista';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';
import { Envio } from './envio';

interface Seleccion {
  /** `undefined`: el primero. `null`: todos cerrados. */
  id: string | null | undefined;
  enfocar: boolean;
}

/** El envío abierto: el elegido o, si ya no está en la lista, el primero. */
function idAbierto(envios: ListaEnvios['envios'], id: Seleccion['id']): string | null {
  if (id === null) return null;
  return envios.find((envio) => envio.id === id)?.id ?? envios[0]?.id ?? null;
}

/** Los datos que enviaron los socios, para que recepción los apruebe o descarte (diseño §4). */
export function RevisarDatos() {
  const { datos, error, recargar } = useConsulta(
    () => pedir('/v1/datos-socio', { esquema: esquemaListaEnvios }),
    'envios-datos',
  );
  // La lista anterior sigue a la vista mientras se recarga: no se pierde lo elegido.
  const [anterior, setAnterior] = useState<ListaEnvios | null>(null);
  if (datos !== null && datos !== anterior) setAnterior(datos);
  const lista = datos ?? anterior;
  const [seleccion, setSeleccion] = useState<Seleccion>({ id: undefined, enfocar: false });
  const [conflicto, setConflicto] = useState<{ id: string; mensaje: string } | null>(null);

  if (error !== null) return <ErrorCarga mensaje={error.message} reintentar={recargar} />;
  if (lista === null) return <Esqueleto filas={5} />;

  const { envios } = lista;
  const abierto = idAbierto(envios, seleccion.id);
  // El envío del conflicto ya no está: el mensaje se muestra sobre la lista.
  const sinEnvio = conflicto !== null && envios.every((envio) => envio.id !== conflicto.id);

  /** Al aprobar o descartar se abre el siguiente, con el foco en él. */
  function resolver(id: string) {
    const posicion = envios.findIndex((envio) => envio.id === id);
    const siguiente = envios[posicion + 1] ?? envios.find((envio) => envio.id !== id);
    setSeleccion({ id: siguiente?.id, enfocar: true });
    recargar();
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="cifras flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
        <p className="text-text-strong">
          {textoFichasPorCompletar(lista.incompletas, lista.activos)}
        </p>
        {envios.length > 0 && (
          <p className="font-semibold text-text-titulo">{textoPorAprobar(envios.length)}</p>
        )}
      </div>
      <AlertaFormulario mensaje={sinEnvio ? conflicto.mensaje : null} />
      {envios.length === 0 ? (
        <EstadoVacio titulo="No hay datos por aprobar." />
      ) : (
        <ul className={CLASE_LISTA}>
          {envios.map((envio) => (
            <Envio
              // Si el socio reenvió o cambió la ficha propuesta, lo elegido parte de nuevo.
              key={`${envio.id}-${String(envio.veces)}-${envio.propuesta?.socioId ?? ''}`}
              envio={envio}
              abierto={envio.id === abierto}
              enfocar={seleccion.enfocar && envio.id === abierto}
              conflicto={conflicto?.id === envio.id ? conflicto.mensaje : null}
              alAlternar={() => {
                setConflicto(null);
                setSeleccion({ id: envio.id === abierto ? null : envio.id, enfocar: false });
              }}
              alIntentar={() => {
                setConflicto(null);
              }}
              alConflicto={(mensaje) => {
                setConflicto({ id: envio.id, mensaje });
                recargar();
              }}
              alActualizar={recargar}
              alResolver={() => {
                resolver(envio.id);
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
