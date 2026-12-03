'use client';

import {
  esquemaPorCobrar,
  ESTADOS_POR_COBRAR,
  formatearPesos,
  type PorCobrar,
  type ResumenDashboard,
} from '@corexa/shared';
import Link from 'next/link';
import { BotonWhatsapp } from '@/components/boton-whatsapp';
import { Avatar } from '@/components/ui/avatar';
import { clasesBoton } from '@/components/ui/boton';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { CLASE_ENLACE_PANEL } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { textoPlazo } from '@/lib/plazos';
import { useConsulta } from '@/lib/usar-consulta';

export type PestanaPorCobrar = 'todos' | (typeof ESTADOS_POR_COBRAR)[number];

type Fila = PorCobrar['socios'][number];

const TEXTO: Record<PestanaPorCobrar, string> = {
  todos: 'Todos por cobrar',
  por_vencer: 'Por vencer',
  vencido: 'Vencidos',
  moroso: 'Morosos',
};

/** Punto de color de cada estado; el nombre siempre va escrito al lado. */
const PUNTO: Record<PestanaPorCobrar, string> = {
  todos: 'bg-brand-deep',
  por_vencer: 'bg-solido-por-vencer',
  vencido: 'bg-solido-vencido',
  moroso: 'bg-solido-moroso',
};

/** Tarjeta de cada estado: fondo suave con borde y texto del estado (contraste ≥ 4,5:1). */
const TARJETA: Record<PestanaPorCobrar, string> = {
  todos: 'border-borde bg-white text-text-titulo',
  por_vencer: 'border-solido-por-vencer bg-estado-por-vencer-fondo text-estado-por-vencer',
  vencido: 'border-solido-vencido bg-estado-vencido-fondo text-estado-vencido',
  moroso: 'border-solido-moroso bg-estado-moroso-fondo text-estado-moroso',
};

/** Etiqueta suave de la fila: texto oscuro sobre el fondo del estado (contraste ≥ 4,5:1). */
const ETIQUETA: Record<PestanaPorCobrar, string> = {
  todos: 'bg-estado-neutro-fondo text-estado-neutro',
  por_vencer: 'border border-solido-por-vencer bg-estado-por-vencer-fondo text-estado-por-vencer',
  vencido: 'border border-solido-vencido bg-estado-vencido-fondo text-estado-vencido',
  moroso: 'border border-solido-moroso bg-estado-moroso-fondo text-estado-moroso',
};

const PESTANAS: readonly PestanaPorCobrar[] = ['todos', ...ESTADOS_POR_COBRAR];

/** Cuántos hay en una pestaña y cuánto suman; sin montos si la API no los envía. */
function cifras({ porEstado, porCobrar }: ResumenDashboard, pestana: PestanaPorCobrar) {
  const estados: readonly (typeof ESTADOS_POR_COBRAR)[number][] =
    pestana === 'todos' ? ESTADOS_POR_COBRAR : [pestana];
  const socios = estados.reduce((suma, estado) => suma + porEstado[estado], 0);
  const monto =
    porCobrar === undefined
      ? null
      : estados.reduce((suma, estado) => suma + porCobrar[estado].monto, 0);
  return { socios, monto };
}

/** Cuántos hay que cobrar y cuánto suman; cada cuadro muestra su lista. */
export function TotalesPorCobrar({
  datos,
  elegida,
  alElegir,
}: Readonly<{
  datos: ResumenDashboard;
  elegida: PestanaPorCobrar;
  alElegir: (pestana: PestanaPorCobrar) => void;
}>) {
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">Lista por cobrar</legend>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {PESTANAS.map((pestana) => {
          const { socios, monto } = cifras(datos, pestana);
          const elegidaAhora = pestana === elegida;
          return (
            <button
              key={pestana}
              type="button"
              aria-pressed={elegidaAhora}
              onClick={() => {
                alElegir(pestana);
              }}
              className={`flex flex-col items-start rounded-tarjeta border-2 p-3 text-left transition-shadow sm:p-4 ${TARJETA[pestana]} ${
                elegidaAhora ? 'ring-2 ring-brand-deep ring-offset-2 ring-offset-surface' : ''
              }`}
            >
              <span className="text-sm font-semibold">{TEXTO[pestana]}</span>
              <span className="cifras text-3xl font-bold tracking-tight">{socios}</span>
              {monto !== null && <span className="cifras text-sm">{formatearPesos(monto)}</span>}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function FilaPorCobrar({
  socio,
  gimnasio,
  puedeCobrar,
}: Readonly<{ socio: Fila; gimnasio: string; puedeCobrar: boolean }>) {
  const idNombre = `por-cobrar-${socio.id}`;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_6rem_8.5rem]">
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
          <span className="truncate text-sm text-text-muted">{socio.plan}</span>
        </span>
      </span>
      <span className="order-3 sm:order-none">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${ETIQUETA[socio.estadoCobranza]}`}
        >
          <span
            aria-hidden="true"
            className={`size-1.5 rounded-full ${PUNTO[socio.estadoCobranza]}`}
          />
          {textoPlazo(socio.estadoCobranza, socio.diasParaVencer)}
        </span>
      </span>
      <span className="cifras text-right font-semibold text-text-titulo">
        {formatearPesos(socio.monto)}
      </span>
      <span className="order-4 flex items-center justify-end gap-2 sm:order-none">
        <BotonWhatsapp
          compacto
          gimnasio={gimnasio}
          socio={{
            nombre: socio.nombre,
            apellido: socio.apellido,
            telefono: socio.telefono,
            aceptaWhatsapp: socio.aceptaWhatsapp,
            // La lista solo trae socios activos con membresía.
            activo: true,
            estadoCobranza: socio.estadoCobranza,
            membresia: { vencimiento: socio.vencimiento },
          }}
        />
        {puedeCobrar && (
          <Link
            href={`/socios/${socio.id}?cobrar=1`}
            aria-describedby={idNombre}
            className={clasesBoton('suave')}
          >
            Cobrar
          </Link>
        )}
      </span>
    </li>
  );
}

function rutaDeLaLista(pestana: PestanaPorCobrar): string {
  const filtro = pestana === 'todos' ? '' : `?estado=${pestana}`;
  return `/v1/dashboard/por-cobrar${filtro}`;
}

/** A quién cobrar, lo más urgente primero, con los botones para hacerlo. */
export function ListaPorCobrar({
  pestana,
  gimnasio,
  puedeCobrar,
}: Readonly<{ pestana: PestanaPorCobrar; gimnasio: string; puedeCobrar: boolean }>) {
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(rutaDeLaLista(pestana), { esquema: esquemaPorCobrar }),
    `por-cobrar-${pestana}`,
  );
  const enSocios = pestana === 'todos' ? '/socios' : `/socios?estado=${pestana}`;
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
      {datos !== null && datos.socios.length === 0 && (
        <p className="p-4 text-sm text-text-muted">No hay socios por cobrar aquí.</p>
      )}
      {datos !== null && datos.socios.length > 0 && (
        <>
          <ul className="divide-y divide-borde">
            {datos.socios.map((socio) => (
              <FilaPorCobrar
                key={socio.id}
                socio={socio}
                gimnasio={gimnasio}
                puedeCobrar={puedeCobrar}
              />
            ))}
          </ul>
          <p className="flex justify-between gap-3 border-t border-borde px-4 py-3 text-sm text-text-muted">
            <span>
              {datos.socios.length} de {datos.total}
            </span>
            <Link href={enSocios} className={CLASE_ENLACE_PANEL}>
              Ver todos
            </Link>
          </p>
        </>
      )}
    </section>
  );
}
