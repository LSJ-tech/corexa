'use client';

import {
  esquemaListaSocios,
  formatearFecha,
  formatearPesos,
  formatearRut,
  formatearTelefono,
  type FechaISO,
  type SocioResumen,
} from '@corexa/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { BotonExportar } from '@/components/socios/boton-exportar';
import { Boton } from '@/components/ui/boton';
import { Entrada, Selector } from '@/components/ui/campo';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

function textoDias(dias: number | null): string {
  if (dias === null) return '';
  if (dias === 0) return 'Vence hoy';
  if (dias > 0) return `Vence en ${dias} ${dias === 1 ? 'día' : 'días'}`;
  return `Vencido hace ${-dias} ${dias === -1 ? 'día' : 'días'}`;
}

/** Estado de cobranza, membresía no activa y renovación pendiente (precio vigente del plan). */
function EstadoSocio({ socio }: Readonly<{ socio: SocioResumen }>) {
  const { estadoCobranza, estadoMembresia, precioRenovacion } = socio;
  const porRenovar =
    estadoCobranza === 'por_vencer' || estadoCobranza === 'vencido' || estadoCobranza === 'moroso';
  return (
    <span className="flex flex-col items-start gap-1 sm:items-end sm:text-right">
      <EtiquetaEstado estado={socio.activo ? estadoCobranza : 'inactivo'} />
      {estadoMembresia !== null && estadoMembresia !== 'activa' && (
        <span className="text-sm text-text-strong">Membresía {estadoMembresia}</span>
      )}
      {porRenovar && precioRenovacion !== null && (
        <span className="cifras text-sm font-semibold text-text-titulo">
          Renovación pendiente: {formatearPesos(precioRenovacion)}
        </span>
      )}
    </span>
  );
}

function ListaSocios() {
  const router = useRouter();
  const parametros = useSearchParams();
  const estado = parametros.get('estado') ?? '';
  const activo = parametros.get('activo') ?? 'si';
  const pagina = Number(parametros.get('pagina') ?? '1');
  const [busqueda, setBusqueda] = useState(parametros.get('q') ?? '');
  const [q, setQ] = useState(busqueda);

  useEffect(() => {
    document.title = 'Socios · COREXA Gym';
  }, []);

  // Espera a que la persona deje de escribir para buscar.
  useEffect(() => {
    const temporizador = setTimeout(() => {
      setQ(busqueda.trim());
    }, 300);
    return () => {
      clearTimeout(temporizador);
    };
  }, [busqueda]);

  const filtros = new URLSearchParams();
  if (q !== '') filtros.set('q', q);
  if (estado !== '') filtros.set('estado', estado);
  filtros.set('activo', activo);
  if (pagina > 1) filtros.set('pagina', String(pagina));
  const consulta = filtros.toString();

  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(`/v1/socios?${consulta}`, { esquema: esquemaListaSocios }),
    consulta,
  );

  function cambiarFiltro(clave: string, valor: string) {
    const nuevos = new URLSearchParams(parametros.toString());
    if (valor === '') nuevos.delete(clave);
    else nuevos.set(clave, valor);
    nuevos.delete('pagina');
    router.replace(`/socios?${nuevos.toString()}`);
  }

  const totalPaginas = datos === null ? 1 : Math.max(1, Math.ceil(datos.total / datos.porPagina));

  return (
    <>
      <EncabezadoPagina
        titulo="Socios"
        descripcion="Busca por nombre, apellido, RUT o teléfono."
        acciones={
          <>
            <BotonExportar />
            <Link
              href="/socios/nuevo"
              className="inline-flex min-h-11 items-center rounded-control bg-brand-primary px-4 text-sm font-semibold text-white hover:bg-brand-primary-hover"
            >
              Nuevo socio
            </Link>
          </>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_12rem_10rem]">
        <Entrada
          etiqueta="Buscar"
          type="search"
          placeholder="Nombre, RUT o teléfono"
          value={busqueda}
          onChange={(e) => {
            setBusqueda(e.target.value);
          }}
        />
        <Selector
          etiqueta="Estado de cobranza"
          value={estado}
          onChange={(e) => {
            cambiarFiltro('estado', e.target.value);
          }}
        >
          <option value="">Todos</option>
          <option value="al_dia">Al día</option>
          <option value="por_vencer">Por vencer</option>
          <option value="vencido">Vencido</option>
          <option value="moroso">Moroso</option>
          <option value="congelado">Congelado</option>
          <option value="sin_membresia">Sin plan</option>
        </Selector>
        <Selector
          etiqueta="Socios"
          value={activo}
          onChange={(e) => {
            cambiarFiltro('activo', e.target.value);
          }}
        >
          <option value="si">Activos</option>
          <option value="no">Inactivos</option>
          <option value="todos">Todos</option>
        </Selector>
      </div>

      {cargando && <Esqueleto filas={6} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && datos.socios.length === 0 && (
        <EstadoVacio
          titulo={
            q === '' && estado === ''
              ? 'Aún no hay socios'
              : 'No encontramos socios con esos filtros'
          }
          {...(q === '' && estado === ''
            ? { descripcion: 'Registra el primero para empezar a controlar sus vencimientos.' }
            : {})}
        />
      )}
      {datos !== null && !cargando && datos.socios.length > 0 && (
        <>
          <p className="mb-2 text-sm text-text-strong">
            {datos.total} {datos.total === 1 ? 'socio' : 'socios'}
          </p>
          <ul className="flex flex-col gap-2">
            {datos.socios.map((socio) => (
              <li key={socio.id}>
                <Link
                  href={`/socios/${socio.id}`}
                  className="grid gap-2 rounded-tarjeta bg-white p-4 shadow-tarjeta hover:shadow-flotante sm:grid-cols-[1.4fr_0.9fr_1.2fr_1fr] sm:items-center"
                >
                  <span className="flex flex-col">
                    <span className="font-semibold text-text-titulo">
                      {socio.nombre} {socio.apellido}
                    </span>
                    <span className="cifras text-sm text-text-muted">
                      {formatearRut(socio.rut)}
                    </span>
                  </span>
                  <span className="cifras text-sm text-text-strong">
                    {formatearTelefono(socio.telefono)}
                  </span>
                  <span className="flex flex-col text-sm">
                    <span className="text-text-strong">
                      {socio.plan?.nombre ?? 'Sin plan vigente'}
                    </span>
                    {socio.vencimiento !== null && (
                      <span className="cifras text-text-muted">
                        {formatearFecha(socio.vencimiento as FechaISO)} ·{' '}
                        {textoDias(socio.diasParaVencer)}
                      </span>
                    )}
                  </span>
                  <EstadoSocio socio={socio} />
                </Link>
              </li>
            ))}
          </ul>
          {totalPaginas > 1 && (
            <div className="mt-4 flex items-center justify-between gap-3">
              <Boton
                variante="secundario"
                disabled={pagina <= 1}
                onClick={() => {
                  cambiarFiltro('pagina', String(pagina - 1));
                }}
              >
                Anterior
              </Boton>
              <span className="text-sm text-text-strong">
                Página {pagina} de {totalPaginas}
              </span>
              <Boton
                variante="secundario"
                disabled={pagina >= totalPaginas}
                onClick={() => {
                  const nuevos = new URLSearchParams(parametros.toString());
                  nuevos.set('pagina', String(pagina + 1));
                  router.replace(`/socios?${nuevos.toString()}`);
                }}
              >
                Siguiente
              </Boton>
            </div>
          )}
        </>
      )}
    </>
  );
}

export default function PaginaSocios() {
  return (
    <Suspense fallback={<Esqueleto filas={6} />}>
      <ListaSocios />
    </Suspense>
  );
}
