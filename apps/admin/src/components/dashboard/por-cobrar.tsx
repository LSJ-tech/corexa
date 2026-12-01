'use client';

import {
  esquemaListaSocios,
  formatearPesos,
  type ResumenDashboard,
  type SocioResumen,
} from '@corexa/shared';
import Link from 'next/link';
import { Avatar } from '@/components/ui/avatar';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { CLASE_ENLACE_PANEL } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { textoPlazo } from '@/lib/plazos';
import { useConsulta } from '@/lib/usar-consulta';
import { plural } from './formato';

export type EstadoPorCobrar = 'por_vencer' | 'vencido' | 'moroso';

const PESTANAS = [
  { estado: 'por_vencer', texto: 'Por vencer', color: 'bg-solido-por-vencer text-brand-deep' },
  { estado: 'vencido', texto: 'Vencidos', color: 'bg-solido-vencido text-brand-deep' },
  { estado: 'moroso', texto: 'Morosos', color: 'bg-solido-moroso text-white' },
] as const;

const FILAS = 8;

/** La primera lista con alguien: lo que vence antes de lo atrasado. */
export function pestanaInicial({ porEstado }: ResumenDashboard): EstadoPorCobrar {
  return PESTANAS.find(({ estado }) => porEstado[estado] > 0)?.estado ?? 'por_vencer';
}

/** El total pendiente y una pestaña de color por cada estado que hay que cobrar. */
export function TotalesPorCobrar({
  datos,
  elegida,
  alElegir,
}: Readonly<{
  datos: ResumenDashboard;
  elegida: EstadoPorCobrar;
  alElegir: (estado: EstadoPorCobrar) => void;
}>) {
  const { renovacionesPendientes, porEstado } = datos;
  return (
    <div className="grid gap-3 lg:grid-cols-4">
      <Link
        href="/morosos"
        className="sobre-oscuro flex flex-col rounded-tarjeta bg-brand-deep p-4 text-white"
      >
        <span className="text-sm text-menu-atenuado">Renovaciones pendientes</span>
        <span className="cifras text-3xl font-bold">
          {formatearPesos(renovacionesPendientes.monto)}
        </span>
        <span className="text-sm text-menu-atenuado">
          {plural(
            renovacionesPendientes.socios,
            'socio vencido o moroso',
            'socios vencidos o morosos',
          )}
        </span>
      </Link>
      <fieldset className="min-w-0 lg:col-span-3">
        <legend className="sr-only">Lista por cobrar</legend>
        <div className="grid h-full grid-cols-3 gap-3">
          {PESTANAS.map(({ estado, texto, color }) => (
            <button
              key={estado}
              type="button"
              aria-pressed={estado === elegida}
              onClick={() => {
                alElegir(estado);
              }}
              className={`flex flex-col items-start justify-center rounded-tarjeta p-3 text-left sm:p-4 ${color} ${
                estado === elegida
                  ? 'outline-3 outline-offset-2 outline-brand-deep outline-solid'
                  : ''
              }`}
            >
              <span className="text-sm font-medium">{texto}</span>
              <span className="cifras text-3xl font-bold">{porEstado[estado]}</span>
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

function Fila({
  socio,
  color,
  puedeCobrar,
}: Readonly<{ socio: SocioResumen; color: string; puedeCobrar: boolean }>) {
  const idNombre = `por-cobrar-${socio.id}`;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_6rem_5.5rem]">
      <span className="flex min-w-0 items-center gap-3">
        <Avatar nombre={socio.nombre} apellido={socio.apellido} />
        <span className="flex min-w-0 flex-col">
          <Link
            id={idNombre}
            href={`/socios/${socio.id}`}
            className="truncate font-semibold text-text-titulo hover:underline"
          >
            {socio.nombre} {socio.apellido}
          </Link>
          <span className="truncate text-sm text-text-muted">{socio.plan?.nombre}</span>
        </span>
      </span>
      <span className="order-3 sm:order-none">
        <span className={`inline-block rounded-md px-2.5 py-0.5 text-xs font-semibold ${color}`}>
          {textoPlazo(socio.estadoCobranza, socio.diasParaVencer)}
        </span>
      </span>
      <span className="cifras text-right font-semibold text-text-titulo">
        {socio.precioRenovacion === null ? '' : formatearPesos(socio.precioRenovacion)}
      </span>
      {puedeCobrar ? (
        <Link
          href={`/socios/${socio.id}?cobrar=1`}
          aria-describedby={idNombre}
          className="order-4 inline-flex min-h-11 items-center justify-center justify-self-end rounded-control bg-brand-primary px-4 text-sm font-semibold text-white hover:bg-brand-primary-hover sm:order-none"
        >
          Cobrar
        </Link>
      ) : (
        <span className="order-4 sm:order-none" />
      )}
    </li>
  );
}

/** A quién cobrarle en el estado elegido, con el botón para hacerlo. */
export function ListaPorCobrar({
  estado,
  total,
  puedeCobrar,
}: Readonly<{ estado: EstadoPorCobrar; total: number; puedeCobrar: boolean }>) {
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(`/v1/socios?activo=si&estado=${estado}`, { esquema: esquemaListaSocios }),
    `por-cobrar-${estado}`,
  );
  const pestana = PESTANAS.find((p) => p.estado === estado) ?? PESTANAS[0];
  // Lo más urgente primero: lo que vence antes, o lleva más días vencido.
  const filas = [...(datos?.socios ?? [])]
    .sort((a, b) => (a.diasParaVencer ?? 0) - (b.diasParaVencer ?? 0))
    .slice(0, FILAS);
  return (
    <section className="min-w-0 overflow-hidden rounded-tarjeta border border-borde bg-white">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-borde px-4 py-3">
        <h2 className="text-base font-bold">Por cobrar</h2>
        <span className="text-sm text-text-muted">El monto es lo que paga al renovar</span>
      </div>
      {cargando && (
        <div className="p-4">
          <Esqueleto filas={4} />
        </div>
      )}
      {error !== null && (
        <div className="p-4">
          <ErrorCarga mensaje={error.message} reintentar={recargar} />
        </div>
      )}
      {datos !== null && filas.length === 0 && (
        <p className="p-4 text-sm text-text-muted">No hay socios en este estado.</p>
      )}
      {filas.length > 0 && (
        <ul className="divide-y divide-borde">
          {filas.map((socio) => (
            <Fila key={socio.id} socio={socio} color={pestana.color} puedeCobrar={puedeCobrar} />
          ))}
        </ul>
      )}
      {total > 0 && (
        <p className="flex justify-between gap-3 border-t border-borde px-4 py-3 text-sm text-text-muted">
          <span>
            {filas.length} de {total}
          </span>
          <Link href={`/socios?estado=${estado}`} className={CLASE_ENLACE_PANEL}>
            Ver todos
          </Link>
        </p>
      )}
    </section>
  );
}
