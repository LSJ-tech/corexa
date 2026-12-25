'use client';

import { esquemaListaSocios, formatearRut, textoTelefono, type SocioResumen } from '@corexa/shared';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { Entrada } from '@/components/ui/campo';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { CLASE_FILA_ENLACE, CLASE_LISTA } from '@/components/ui/lista';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

/** Lo que distingue a un socio de otro con el mismo nombre. */
function detalleDe(socio: SocioResumen): string {
  const rut = socio.rut === null ? 'RUT pendiente' : formatearRut(socio.rut);
  const inactivo = socio.activo ? '' : ' · Inactivo';
  return `${rut} · ${textoTelefono(socio.telefono)}${inactivo}`;
}

function Resultados({ q, alElegir }: Readonly<{ q: string; alElegir: (id: string) => void }>) {
  const { datos, error, cargando, recargar } = useConsulta(
    () =>
      pedir(`/v1/socios?${new URLSearchParams({ q, activo: 'todos' }).toString()}`, {
        esquema: esquemaListaSocios,
      }),
    `buscar-socio-${q}`,
  );
  if (cargando) return <Esqueleto filas={2} />;
  if (error !== null) return <ErrorCarga mensaje={error.message} reintentar={recargar} />;
  if (datos === null) return null;
  if (datos.socios.length === 0) {
    return (
      <output className="block text-sm text-text-muted">
        No encontramos socios con esa búsqueda.
      </output>
    );
  }
  return (
    <>
      <ul className={CLASE_LISTA}>
        {datos.socios.map((socio) => (
          <li key={socio.id}>
            <button
              type="button"
              className={`flex w-full flex-col items-start text-left ${CLASE_FILA_ENLACE}`}
              onClick={() => {
                alElegir(socio.id);
              }}
            >
              <span className="font-semibold text-text-titulo">
                {socio.nombre} {socio.apellido}
              </span>
              <span className="cifras text-sm text-text-muted">{detalleDe(socio)}</span>
            </button>
          </li>
        ))}
      </ul>
      {datos.total > datos.socios.length && (
        <output className="block text-sm text-text-muted">
          Hay más resultados: escribe algo más para acotar.
        </output>
      )}
    </>
  );
}

/** Busca la ficha a mano, también entre los inactivos. Con `enfocar`, parte en el buscador. */
export function BuscarSocio({
  enfocar,
  alElegir,
}: Readonly<{ enfocar: boolean; alElegir: (id: string) => void }>) {
  const [texto, setTexto] = useState('');
  const [q, setQ] = useState('');
  const formulario = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (enfocar) formulario.current?.querySelector('input')?.focus();
  }, [enfocar]);

  // Espera a que la persona deje de escribir para buscar.
  useEffect(() => {
    const temporizador = setTimeout(() => {
      setQ(texto.trim());
    }, 300);
    return () => {
      clearTimeout(temporizador);
    };
  }, [texto]);

  function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setQ(texto.trim());
  }

  return (
    <div className="flex flex-col gap-3">
      <form ref={formulario} onSubmit={enviar}>
        <Entrada
          etiqueta="Busca al socio"
          type="search"
          placeholder="Nombre, RUT o teléfono"
          autoComplete="off"
          maxLength={80}
          value={texto}
          onChange={(e) => {
            setTexto(e.target.value);
          }}
        />
      </form>
      {q !== '' && <Resultados q={q} alElegir={alElegir} />}
      <p className="text-sm text-text-muted">
        Si no está en Socios, descártalo e inscríbelo con &quot;Nuevo socio&quot;.
      </p>
    </div>
  );
}
