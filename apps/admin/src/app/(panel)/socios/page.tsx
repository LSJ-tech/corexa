'use client';

import {
  esquemaFiltrosSocios,
  esquemaListaSocios,
  esquemaPlan,
  esquemaResumenDashboard,
  formatearFecha,
  etiquetaDeuda,
  formatearPesos,
  formatearRut,
  textoTelefono,
  tienePermiso,
  type FechaISO,
  type SocioResumen,
} from '@corexa/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { z } from 'zod';
import { EnlaceDatosPorAprobar } from '@/components/datos-socio/enlace';
import { BotonExportar } from '@/components/socios/boton-exportar';
import { CompletarRut } from '@/components/socios/completar-rut';
import { FiltroEstado } from '@/components/socios/filtro-estado';
import { Avatar } from '@/components/ui/avatar';
import { Boton, clasesBoton } from '@/components/ui/boton';
import { Entrada, Selector } from '@/components/ui/campo';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { busquedaPendiente, escucharBusqueda } from '@/lib/busqueda';
import { textoPlazo } from '@/lib/plazos';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

/** Columnas compartidas por el encabezado y las filas de la lista. */
const COLUMNAS = 'sm:grid-cols-[1.5fr_1fr_1.4fr_1.1fr_0.7fr_5.5rem] sm:items-center sm:gap-3';

/** Días que vino esta semana, contra el máximo de su plan. */
function Semana({ socio }: Readonly<{ socio: SocioResumen }>) {
  const { visitasSemana, maximoVisitas } = socio;
  if (visitasSemana === undefined) return <span />;
  const tope = maximoVisitas ?? null;
  const unidad = visitasSemana === 1 ? 'día' : 'días';
  const texto = tope === null ? `${visitasSemana} ${unidad}` : `${visitasSemana} de ${tope}`;
  const pasado = tope !== null && visitasSemana > tope;
  return (
    <span
      className={`cifras text-sm ${pasado ? 'font-semibold text-estado-vencido' : 'text-text-strong'}`}
    >
      <span className="sm:sr-only">Esta semana: </span>
      {texto}
      {pasado && <span className="sr-only"> (pasó su plan)</span>}
    </span>
  );
}

/** Estado de cobranza, membresía no activa y renovación pendiente (precio vigente del plan). */
function EstadoSocio({ socio }: Readonly<{ socio: SocioResumen }>) {
  const { estadoCobranza, estadoMembresia, precioRenovacion } = socio;
  const porRenovar =
    estadoCobranza === 'por_vencer' || estadoCobranza === 'vencido' || estadoCobranza === 'moroso';
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-col sm:items-start">
      <EtiquetaEstado estado={socio.activo ? estadoCobranza : 'inactivo'} />
      {estadoMembresia !== null && estadoMembresia !== 'activa' && (
        <span className="text-sm text-text-strong">Membresía {estadoMembresia}</span>
      )}
      {porRenovar && precioRenovacion !== null && (
        <span className="cifras text-xs font-semibold text-text-titulo">
          {etiquetaDeuda(socio.mesesAdeudados)}: {formatearPesos(precioRenovacion)}
        </span>
      )}
    </span>
  );
}

/** El RUT de la fila o, si falta, la marca y el botón para completarlo. */
function RutSocio({
  socio,
  idNombre,
  alCompletar,
}: Readonly<{ socio: SocioResumen; idNombre: string; alCompletar: () => void }>) {
  if (socio.rut !== null) {
    return <span className="cifras text-sm text-text-muted">{formatearRut(socio.rut)}</span>;
  }
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-sm font-semibold text-estado-vencido">RUT pendiente</span>
      <CompletarRut socio={socio} alCompletar={alCompletar} descritoPor={idNombre} />
    </span>
  );
}

/** Toda la fila abre la ficha; "Cobrar" lleva directo al cobro. */
function FilaSocio({
  socio,
  puedeCobrar,
  alCompletar,
}: Readonly<{ socio: SocioResumen; puedeCobrar: boolean; alCompletar: () => void }>) {
  const idNombre = `socio-${socio.id}`;
  const cobrable = puedeCobrar && socio.activo && socio.estadoMembresia === 'activa';
  return (
    <li
      className={`relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 px-4 py-3 hover:bg-surface ${COLUMNAS}`}
    >
      <span className="col-span-2 flex min-w-0 items-center gap-3 sm:col-span-1">
        <Avatar nombre={socio.nombre} apellido={socio.apellido} />
        <span className="flex min-w-0 flex-col">
          {/* El enlace del nombre cubre la fila completa. */}
          <Link
            id={idNombre}
            href={`/socios/${socio.id}`}
            className="truncate font-semibold text-text-titulo after:absolute after:inset-0"
          >
            {socio.nombre} {socio.apellido}
          </Link>
          <RutSocio socio={socio} idNombre={idNombre} alCompletar={alCompletar} />
        </span>
      </span>
      <span className="cifras col-span-2 text-sm text-text-strong sm:col-span-1">
        {textoTelefono(socio.telefono)}
      </span>
      <span className="col-span-2 flex flex-wrap gap-x-2 text-sm sm:col-span-1 sm:flex-col">
        <span className="text-text-strong">{socio.plan?.nombre ?? 'Sin plan vigente'}</span>
        {socio.vencimiento !== null && (
          <span className="cifras text-text-muted">
            {formatearFecha(socio.vencimiento as FechaISO)} ·{' '}
            {textoPlazo(socio.estadoCobranza, socio.diasParaVencer)}
          </span>
        )}
      </span>
      <EstadoSocio socio={socio} />
      <span className="col-span-2 sm:col-span-1">
        <Semana socio={socio} />
      </span>
      {cobrable ? (
        <Link
          href={`/socios/${socio.id}?cobrar=1`}
          aria-describedby={idNombre}
          className={clasesBoton('suave', 'relative z-10 self-center justify-self-end')}
        >
          Cobrar
        </Link>
      ) : (
        <span />
      )}
    </li>
  );
}

function busquedaInicial(deLaDireccion: string | null): string {
  return busquedaPendiente() || (deLaDireccion ?? '');
}

/** Los filtros de la lista como los pide la API (`/v1/socios?...`). */
function consultaDeSocios(f: {
  q: string;
  estado: string;
  planId: string;
  sinRut: boolean;
  edad: string;
  conCobro: boolean;
  activo: string;
  pagina: number;
}): string {
  const filtros = new URLSearchParams();
  if (f.q !== '') filtros.set('q', f.q);
  if (f.estado !== '') filtros.set('estado', f.estado);
  if (f.planId !== '') filtros.set('planId', f.planId);
  if (f.sinRut) filtros.set('rutPendiente', 'si');
  if (f.edad !== '') filtros.set('edad', f.edad);
  if (f.conCobro) filtros.set('cobroAutomatico', 'si');
  filtros.set('activo', f.activo);
  if (f.pagina > 1) filtros.set('pagina', String(f.pagina));
  return filtros.toString();
}

function ListaSocios() {
  const router = useRouter();
  const parametros = useSearchParams();
  const { usuario } = useSesion();
  const puedeCobrar = usuario !== null && tienePermiso(usuario.rol, 'pagos.registrar');
  const estado = parametros.get('estado') ?? '';
  const activo = parametros.get('activo') ?? 'si';
  const planId = parametros.get('planId') ?? '';
  const sinRut = parametros.get('rutPendiente') === 'si';
  const conCobro = parametros.get('cobroAutomatico') === 'si';
  // Un valor que la API no conoce se ignora.
  const edad =
    esquemaFiltrosSocios.shape.edad.safeParse(parametros.get('edad') ?? undefined).data ?? '';
  const pagina = Number(parametros.get('pagina') ?? '1');
  // Puede venir del buscador del encabezado.
  const [busqueda, setBusqueda] = useState(() => busquedaInicial(parametros.get('q')));
  const [q, setQ] = useState(busqueda);

  useEffect(() => {
    document.title = 'Socios · Corexa Gym';
  }, []);

  // Una búsqueda desde el encabezado con la lista abierta parte de cero, sin filtros.
  useEffect(
    () =>
      escucharBusqueda((texto) => {
        setBusqueda(texto);
        setQ(texto);
        router.replace('/socios');
      }),
    [router],
  );

  // Espera a que la persona deje de escribir para buscar.
  useEffect(() => {
    const temporizador = setTimeout(() => {
      setQ(busqueda.trim());
    }, 300);
    return () => {
      clearTimeout(temporizador);
    };
  }, [busqueda]);

  const consulta = consultaDeSocios({
    q,
    estado,
    planId,
    sinRut,
    edad,
    conCobro,
    activo,
    pagina,
  });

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

  const sinFiltros = q === '' && estado === '' && !sinRut && edad === '' && !conCobro;
  // El filtro solo se ofrece si hay socios con cobro automático (o si ya está puesto). Se recuerda
  // lo último que dijo la API para que no desaparezca mientras carga otra búsqueda.
  const [hayCobro, setHayCobro] = useState(false);
  if (datos !== null && datos.hayConCobroAutomatico !== hayCobro) {
    setHayCobro(datos.hayConCobroAutomatico);
  }
  const ofreceCobro = conCobro || hayCobro;
  const totalPaginas = datos === null ? 1 : Math.max(1, Math.ceil(datos.total / datos.porPagina));
  // Las cantidades del filtro son de los socios activos; si fallan, se filtra sin ellas.
  const conteos = useConsulta(
    () => pedir('/v1/dashboard', { esquema: esquemaResumenDashboard }),
    'socios-conteos',
  );
  const planes = useConsulta(
    () => pedir('/v1/planes', { esquema: z.object({ planes: z.array(esquemaPlan) }) }),
    'socios-planes',
  );

  return (
    <>
      <EncabezadoPagina
        titulo="Socios"
        descripcion="Busca por nombre, apellido, RUT o teléfono."
        acciones={
          <>
            <EnlaceDatosPorAprobar />
            <BotonExportar />
            <Link href="/socios/nuevo" className={clasesBoton('primario')}>
              Nuevo socio
            </Link>
          </>
        }
      />

      <FiltroEstado
        elegido={estado}
        // Las cantidades son de todos los planes: con uno elegido no corresponden.
        conteos={activo === 'si' && planId === '' ? conteos.datos : null}
        alElegir={(valor) => {
          cambiarFiltro('estado', valor);
        }}
      />

      {/* Son cinco o seis filtros: en una sola fila no caben. */}
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
          etiqueta="Plan"
          value={planId}
          onChange={(e) => {
            cambiarFiltro('planId', e.target.value);
          }}
        >
          <option value="">Todos los planes</option>
          {planes.datos?.planes.map((plan) => (
            <option key={plan.id} value={plan.id}>
              {plan.nombre}
            </option>
          ))}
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
        <Selector
          etiqueta="RUT"
          value={sinRut ? 'si' : ''}
          onChange={(e) => {
            cambiarFiltro('rutPendiente', e.target.value);
          }}
        >
          <option value="">Todos</option>
          <option value="si">Sin RUT</option>
        </Selector>
        <Selector
          etiqueta="Edad"
          value={edad}
          onChange={(e) => {
            cambiarFiltro('edad', e.target.value);
          }}
        >
          <option value="">Todas</option>
          <option value="menor">Menores de edad</option>
          <option value="mayor">Mayores de edad</option>
          <option value="sin_fecha">Sin fecha de nacimiento</option>
        </Selector>
        {ofreceCobro && (
          <Selector
            etiqueta="Cobro automático"
            value={conCobro ? 'si' : ''}
            onChange={(e) => {
              cambiarFiltro('cobroAutomatico', e.target.value);
            }}
          >
            <option value="">Todos</option>
            <option value="si">Con cobro automático</option>
          </Selector>
        )}
      </div>

      {cargando && <Esqueleto filas={6} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && datos.socios.length === 0 && (
        <EstadoVacio
          titulo={sinFiltros ? 'Aún no hay socios' : 'No encontramos socios con esos filtros'}
          {...(sinFiltros
            ? { descripcion: 'Registra el primero para empezar a controlar sus vencimientos.' }
            : {})}
        />
      )}
      {datos !== null && !cargando && datos.socios.length > 0 && (
        <>
          <p className="mb-2 text-sm text-text-strong">
            {datos.total} {datos.total === 1 ? 'socio' : 'socios'}
            {sinRut && ' sin RUT'}
            {conCobro && ' con cobro automático'}
          </p>
          <div className="overflow-hidden rounded-tarjeta border border-borde bg-white">
            <div
              aria-hidden="true"
              className={`hidden border-b border-borde bg-surface px-4 py-2 text-xs font-semibold text-text-muted sm:grid ${COLUMNAS}`}
            >
              <span>Socio</span>
              <span>Teléfono</span>
              <span>Plan y vencimiento</span>
              <span>Estado</span>
              <span>Esta semana</span>
              <span />
            </div>
            <ul className="divide-y divide-borde">
              {datos.socios.map((socio) => (
                <FilaSocio
                  key={socio.id}
                  socio={socio}
                  puedeCobrar={puedeCobrar}
                  alCompletar={recargar}
                />
              ))}
            </ul>
          </div>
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
