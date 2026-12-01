import {
  formatearPesos,
  mismoDiaDelMesAnterior,
  type FechaISO,
  type ResumenDashboard,
} from '@corexa/shared';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { mesCorto, nombreDeMes, pesosCortos, techoDelEje } from './formato';
import { ProyeccionDelMes } from './proyeccion';

type Finanzas = NonNullable<ResumenDashboard['finanzas']>;
type Mes = Finanzas['meses'][number];

const MEDIOS = [
  ['transferencia', 'Transferencia'],
  ['efectivo', 'Efectivo'],
  ['tarjeta', 'Tarjeta'],
  ['link', 'Link de pago'],
] as const;

/** Marcas del eje, como fracción del tope. */
const MARCAS = [1, 0.5, 0];

/** El globo de los extremos se alinea hacia adentro para no salirse del panel. */
function alineacion(indice: number, total: number): string {
  if (indice === 0) return 'left-0';
  if (indice === total - 1) return 'right-0';
  return 'left-1/2 -translate-x-1/2';
}

/** Una columna: se puede enfocar o tocar para leer el monto exacto. */
function Columna({
  mes,
  techo,
  actual,
  etiquetada,
  globo,
}: Readonly<{ mes: Mes; techo: number; actual: boolean; etiquetada: boolean; globo: string }>) {
  const nombre = nombreDeMes(mes.mes);
  const monto = formatearPesos(mes.monto);
  const alto = `${(mes.monto / techo) * 100}%`;
  const enCurso = actual ? ', en curso' : '';
  const color = actual ? 'bg-solido-por-vencer' : 'bg-brand-accent group-hover:bg-intenso-suave';
  return (
    <button
      type="button"
      aria-label={`${nombre}${enCurso}: ${monto}`}
      className="group relative flex size-full items-end justify-center focus-visible:-outline-offset-2"
    >
      {etiquetada && (
        <span
          aria-hidden="true"
          className="cifras absolute text-xs font-semibold text-white group-hover:invisible group-focus:invisible"
          style={{ bottom: `calc(${alto} + 0.25rem)` }}
        >
          {pesosCortos(mes.monto)}
        </span>
      )}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute z-10 hidden rounded-control bg-brand-deep px-2.5 py-1.5 text-left text-xs whitespace-nowrap text-white shadow-flotante group-hover:block group-focus:block ${globo}`}
        style={{ bottom: `calc(${alto} + 0.5rem)` }}
      >
        <span className="block text-menu-atenuado">
          {nombre}
          {enCurso}
        </span>
        <span className="cifras block font-semibold">{monto}</span>
      </span>
      <span
        aria-hidden="true"
        className={`block w-full max-w-9 rounded-t ${color}`}
        style={{ height: alto }}
      />
    </button>
  );
}

function Barras({ meses }: Readonly<{ meses: Finanzas['meses'] }>) {
  const mayor = Math.max(...meses.map((m) => m.monto));
  const techo = techoDelEje(mayor);
  return (
    <div className="mt-8 grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-2">
      <div aria-hidden="true" className="relative h-48">
        {MARCAS.map((marca) => (
          <span
            key={marca}
            className="cifras absolute right-0 -translate-y-1/2 text-xs text-intenso-suave"
            style={{ top: `${(1 - marca) * 100}%` }}
          >
            {pesosCortos(techo * marca)}
          </span>
        ))}
      </div>
      <div className="relative h-48">
        {MARCAS.map((marca) => (
          <span
            key={marca}
            aria-hidden="true"
            className="absolute inset-x-0 border-t border-white/15"
            style={{ top: `${(1 - marca) * 100}%` }}
          />
        ))}
        <ul aria-label="Ingresos por mes" className="relative flex h-full gap-1 sm:gap-3">
          {meses.map((mes, i) => (
            <li key={mes.mes} className="h-full min-w-0 flex-1">
              <Columna
                mes={mes}
                techo={techo}
                actual={i === meses.length - 1}
                // Solo el mes en curso y el más alto llevan el monto a la vista.
                etiquetada={i === meses.length - 1 || mes.monto === mayor}
                globo={alineacion(i, meses.length)}
              />
            </li>
          ))}
        </ul>
      </div>
      <span />
      <div aria-hidden="true" className="mt-2 flex gap-1 text-center text-xs text-white sm:gap-3">
        {meses.map((mes, i) => (
          <span key={mes.mes} className="min-w-0 flex-1">
            {mesCorto(mes.mes)}
            {i === meses.length - 1 && (
              <span className="block text-[0.6875rem] whitespace-nowrap text-intenso-suave">
                en curso
              </span>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Comparación con los mismos días del mes anterior; sin datos previos no hay porcentaje. */
function Comparacion({ variacion, hoy }: Readonly<{ variacion: number | null; hoy: FechaISO }>) {
  const anterior = mismoDiaDelMesAnterior(hoy);
  const dia = Number(anterior.slice(8));
  const mes = nombreDeMes(anterior);
  const periodo = dia === 1 ? `el 1 de ${mes}` : `del 1 al ${dia} de ${mes}`;
  if (variacion === null) return <>Sin ingresos {periodo}</>;
  if (variacion === 0) return <>Igual que {periodo}</>;
  const baja = variacion < 0;
  const porcentaje = Math.abs(variacion).toString().replace('.', ',');
  return (
    <>
      <span className="font-semibold text-white">
        <span aria-hidden="true">{baja ? '▼ ' : '▲ '}</span>
        {porcentaje}% {baja ? 'menos' : 'más'}
      </span>{' '}
      que {periodo}
    </>
  );
}

/** Lo cobrado en el mes y los últimos seis, con el total del período. */
export function GraficoIngresos({
  finanzas,
  hoy,
  atrasado,
}: Readonly<{
  finanzas: Finanzas;
  hoy: FechaISO;
  atrasado: ResumenDashboard['renovacionesPendientes'];
}>) {
  const { meses } = finanzas;
  const total = meses.reduce((suma, mes) => suma + mes.monto, 0);
  return (
    <section className="sobre-oscuro min-w-0 rounded-tarjeta bg-brand-intenso p-4 text-white sm:p-5">
      <p className="text-sm text-intenso-suave">Cobrado en {nombreDeMes(hoy)}</p>
      <p className="cifras text-3xl font-bold">{formatearPesos(finanzas.ingresosMes)}</p>
      <p className="text-sm text-intenso-suave">
        <Comparacion variacion={finanzas.variacion} hoy={hoy} />
      </p>
      {finanzas.proyeccion !== undefined && (
        <ProyeccionDelMes
          proyeccion={finanzas.proyeccion}
          cobrado={finanzas.ingresosMes}
          atrasado={atrasado}
          hoy={hoy}
        />
      )}
      <h2 className="mt-5 text-sm font-semibold text-white">Ingresos de los últimos 6 meses</h2>
      {total === 0 ? (
        <p className="mt-3 rounded-control bg-white/10 p-4 text-sm">
          Aún no hay pagos registrados en estos meses. El gráfico aparece cuando registres pagos.
        </p>
      ) : (
        <>
          <Barras meses={meses} />
          <p className="mt-3 text-xs text-intenso-suave">
            Total del período {formatearPesos(total)}. Solo pagos no anulados.
          </p>
        </>
      )}
    </section>
  );
}

/** Cómo entró el dinero del mes. */
export function PagosPorMedio({
  porMedio,
  hoy,
}: Readonly<{ porMedio: Finanzas['porMedio']; hoy: string }>) {
  const total = MEDIOS.reduce((suma, [clave]) => suma + porMedio[clave], 0);
  return (
    <Tarjeta>
      <TituloPanel titulo={`Pagos de ${nombreDeMes(hoy)} por medio`} />
      <dl className="mt-2 divide-y divide-borde text-sm">
        {MEDIOS.map(([clave, texto]) => (
          <div key={clave} className="flex items-baseline gap-3 py-2">
            <dt className="flex-1">{texto}</dt>
            <dd className="cifras font-semibold text-text-titulo">
              {formatearPesos(porMedio[clave])}
            </dd>
            <dd className="cifras w-10 text-right text-xs text-text-muted">
              {total === 0 ? 0 : Math.round((porMedio[clave] / total) * 100)}%
            </dd>
          </div>
        ))}
      </dl>
    </Tarjeta>
  );
}
