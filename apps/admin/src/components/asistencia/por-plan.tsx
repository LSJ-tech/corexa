import type { ReporteAsistencia } from '@corexa/shared';
import type { ReactNode } from 'react';
import { cantidad } from '@/components/reportes/cifra';
import { Tarjeta } from '@/components/ui/tarjeta';

type Fila = ReporteAsistencia['porPlan'][number];

const TITULO = 'Asistencia por plan';

/** "Sin plan" no tiene a quién contar: se ve un guion y se lee "No aplica". */
function NoVinieron({ valor }: Readonly<{ valor: number | null }>) {
  if (valor !== null) return cantidad(valor);
  return (
    <>
      <span aria-hidden="true">–</span>
      <span className="sr-only">No aplica</span>
    </>
  );
}

/** Las cuatro cifras de un plan: las mismas en la tabla y en las tarjetas del celular. */
const CIFRAS: { nombre: string; valor: (fila: Fila) => ReactNode }[] = [
  { nombre: 'Ingresos', valor: (f) => cantidad(f.ingresos) },
  { nombre: 'Personas', valor: (f) => cantidad(f.personas) },
  { nombre: 'Visitas por persona', valor: (f) => cantidad(f.visitasPorPersona) },
  { nombre: 'No vinieron', valor: (f) => <NoVinieron valor={f.noVinieron} /> },
];

const claveDe = (fila: Fila): string => fila.planId ?? 'sin-plan';

function Tabla({ filas }: Readonly<{ filas: Fila[] }>) {
  return (
    <table
      aria-label={TITULO}
      className="hidden w-full table-fixed border-collapse text-sm text-text-strong sm:table"
    >
      <thead>
        <tr className="border-b border-borde">
          <th scope="col" className="w-2/5 py-2 pr-2 text-left align-bottom font-semibold">
            Plan
          </th>
          {CIFRAS.map((c) => (
            <th
              key={c.nombre}
              scope="col"
              className="px-1 py-2 text-right align-bottom font-semibold"
            >
              {c.nombre}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-borde">
        {filas.map((fila) => (
          <tr key={claveDe(fila)}>
            <th
              scope="row"
              className="py-2 pr-2 text-left font-semibold break-words text-text-titulo"
            >
              {fila.plan}
            </th>
            {CIFRAS.map((c) => (
              <td key={c.nombre} className="cifras px-1 py-2 text-right">
                {c.valor(fila)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Tarjetas({ filas }: Readonly<{ filas: Fila[] }>) {
  return (
    <ul aria-label={TITULO} className="divide-y divide-borde sm:hidden">
      {filas.map((fila) => (
        <li key={claveDe(fila)} className="py-3 first:pt-0">
          <h3 className="text-sm font-semibold break-words text-text-titulo">{fila.plan}</h3>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
            {CIFRAS.map((c) => (
              <div key={c.nombre}>
                <dt className="text-xs text-text-muted">{c.nombre}</dt>
                <dd className="cifras text-sm font-semibold text-text-titulo">{c.valor(fila)}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}

/** Ingresos, personas y ausentes de cada plan en el rango, a todo el ancho. */
export function AsistenciaPorPlan({ filas }: Readonly<{ filas: Fila[] }>) {
  return (
    <Tarjeta className="min-w-0 lg:col-span-2">
      <h2 className="mb-3 text-base font-bold">{TITULO}</h2>
      {filas.every((f) => f.ingresos === 0) && (
        <p className="mb-3 text-sm text-text-strong">Sin ingresos en estas fechas.</p>
      )}
      {filas.length > 0 && (
        <>
          <Tabla filas={filas} />
          <Tarjetas filas={filas} />
          <p className="mt-3 text-xs text-text-muted">
            &quot;No vinieron&quot; son los socios activos que hoy tienen ese plan y no entraron en
            estas fechas.
          </p>
        </>
      )}
    </Tarjeta>
  );
}
