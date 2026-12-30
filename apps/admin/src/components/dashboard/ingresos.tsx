import { formatearPesos, type FechaISO, type ResumenDashboard } from '@corexa/shared';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { alineacion, CLASE_COLUMNA, DibujoColumna } from './columna';
import { Comparacion, mismosDiasDelMesAnterior } from './comparacion';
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
    <button type="button" aria-label={`${nombre}${enCurso}: ${monto}`} className={CLASE_COLUMNA}>
      <DibujoColumna
        alto={alto}
        barra={`max-w-9 ${color}`}
        etiqueta={etiquetada ? pesosCortos(mes.monto) : null}
        claseEtiqueta="text-white"
        globo={globo}
      >
        <span className="block text-menu-atenuado">
          {nombre}
          {enCurso}
        </span>
        <span className="cifras block font-semibold">{monto}</span>
      </DibujoColumna>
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
  const periodo = mismosDiasDelMesAnterior(hoy);
  return (
    <section className="sobre-oscuro min-w-0 rounded-tarjeta bg-brand-intenso p-4 text-white sm:p-5">
      <p className="text-sm text-intenso-suave">Cobrado en {nombreDeMes(hoy)}</p>
      <p className="cifras text-3xl font-bold">{formatearPesos(finanzas.ingresosMes)}</p>
      <p className="text-sm text-intenso-suave">
        <Comparacion
          variacion={finanzas.variacion}
          periodo={periodo}
          sinDatos={`Sin ingresos ${periodo}`}
        />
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
