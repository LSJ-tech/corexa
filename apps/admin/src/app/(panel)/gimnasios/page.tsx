'use client';

import {
  esquemaResumenPlataforma,
  type FechaISO,
  type FilaPlataforma,
  type Gimnasio,
} from '@corexa/shared';
import { useEffect, useMemo, useState } from 'react';
import { FormularioGimnasio, type Temporal } from '@/components/gimnasios/formulario-gimnasio';
import { EntrarComoSoporte } from '@/components/gimnasios/entrar-soporte';
import { PasswordTemporal } from '@/components/password-temporal';
import { FilaGimnasio } from '@/components/plataforma/fila-gimnasio';
import { TotalesPlataforma } from '@/components/plataforma/totales';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { CLASE_LISTA } from '@/components/ui/lista';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

type Filtro = 'todos' | 'avisos' | 'atencion' | 'prueba' | 'pagando' | 'cerrados';

const FILTROS: { clave: Filtro; texto: string }[] = [
  { clave: 'todos', texto: 'Todos' },
  { clave: 'avisos', texto: 'Avisaron una transferencia' },
  { clave: 'atencion', texto: 'Requieren atención' },
  { clave: 'prueba', texto: 'En prueba' },
  { clave: 'pagando', texto: 'Pagando' },
  { clave: 'cerrados', texto: 'Suspendidos o cancelados' },
];

const PAGANDO = new Set(['activa', 'por_vencer', 'vencida']);
const CERRADOS = new Set(['suspendida', 'cancelada']);

const cumple: Record<Filtro, (fila: FilaPlataforma) => boolean> = {
  todos: () => true,
  avisos: (fila) => fila.aviso !== null,
  atencion: (fila) => fila.alertas.some((alerta) => alerta.gravedad !== 'baja'),
  prueba: (fila) => fila.suscripcion?.estado === 'en_prueba',
  pagando: (fila) => PAGANDO.has(fila.suscripcion?.estado ?? ''),
  cerrados: (fila) => CERRADOS.has(fila.suscripcion?.estado ?? '') || !fila.gimnasio.activo,
};

export default function PaginaGimnasios() {
  const [creando, setCreando] = useState(false);
  const [temporal, setTemporal] = useState<Temporal | null>(null);
  const [entrando, setEntrando] = useState<Gimnasio | null>(null);
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [busqueda, setBusqueda] = useState('');
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/plataforma/resumen', { esquema: esquemaResumenPlataforma }),
    'plataforma-resumen',
  );

  useEffect(() => {
    document.title = 'Gimnasios · Corexa Gym';
  }, []);

  const visibles = useMemo(() => {
    if (datos === null) return [];
    const texto = busqueda.trim().toLowerCase();
    return datos.filas.filter(
      (fila) =>
        cumple[filtro](fila) &&
        (texto === '' || fila.gimnasio.nombre.toLowerCase().includes(texto)),
    );
  }, [datos, filtro, busqueda]);

  return (
    <>
      <EncabezadoPagina
        titulo="Gimnasios"
        descripcion="Tus gimnasios clientes: cómo te pagan, cómo usan el sistema y qué pide atención. Solo ves cantidades, nunca datos de sus socios."
        acciones={
          <Boton
            onClick={() => {
              setCreando(true);
            }}
          >
            Nuevo gimnasio
          </Boton>
        }
      />
      {cargando && <Esqueleto filas={4} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && (
        <>
          <TotalesPlataforma totales={datos.totales} />
          {datos.filas.length === 0 ? (
            <EstadoVacio titulo="Aún no hay gimnasios" />
          ) : (
            <>
              <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <fieldset className="flex flex-wrap gap-2">
                  <legend className="sr-only">Filtrar gimnasios</legend>
                  {FILTROS.map(({ clave, texto }) => {
                    const cantidad = datos.filas.filter(cumple[clave]).length;
                    const activo = filtro === clave;
                    return (
                      <button
                        key={clave}
                        type="button"
                        aria-pressed={activo}
                        onClick={() => {
                          setFiltro(clave);
                        }}
                        className={`min-h-11 rounded-control border px-3 text-sm font-semibold transition-colors ${
                          activo
                            ? 'border-brand-primary bg-brand-primary text-white'
                            : 'border-borde bg-white text-text-titulo hover:bg-surface'
                        }`}
                      >
                        {texto} <span className="cifras opacity-80">{cantidad}</span>
                      </button>
                    );
                  })}
                </fieldset>
                <div className="sm:w-64">
                  <Entrada
                    etiqueta="Buscar por nombre"
                    type="search"
                    value={busqueda}
                    onChange={(e) => {
                      setBusqueda(e.target.value);
                    }}
                  />
                </div>
              </div>
              {visibles.length === 0 ? (
                <EstadoVacio titulo="Ningún gimnasio coincide con ese filtro" />
              ) : (
                <ul className={CLASE_LISTA}>
                  {visibles.map((fila) => (
                    <FilaGimnasio
                      key={fila.gimnasio.id}
                      fila={fila}
                      hoy={datos.hoy as FechaISO}
                      alEntrar={() => {
                        setEntrando(fila.gimnasio);
                      }}
                    />
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}

      <Dialogo
        abierto={creando}
        titulo="Nuevo gimnasio"
        alCerrar={() => {
          setCreando(false);
        }}
      >
        {creando && (
          <FormularioGimnasio
            alCancelar={() => {
              setCreando(false);
            }}
            alCrear={(nuevo) => {
              setCreando(false);
              setTemporal(nuevo);
              recargar();
            }}
          />
        )}
      </Dialogo>
      <EntrarComoSoporte
        gimnasio={entrando}
        alCerrar={() => {
          setEntrando(null);
        }}
      />
      <PasswordTemporal
        datos={temporal}
        alCerrar={() => {
          setTemporal(null);
        }}
      />
    </>
  );
}
