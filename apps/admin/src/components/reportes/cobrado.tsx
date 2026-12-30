import {
  formatearPesos,
  mismoDiaDelMesAnterior,
  type FechaISO,
  type ReporteMes,
} from '@corexa/shared';
import Link from 'next/link';
import { alineacion, CLASE_COLUMNA, DibujoColumna } from '@/components/dashboard/columna';
import { Comparacion, mismosDiasDelMesAnterior } from '@/components/dashboard/comparacion';
import { mesCorto, nombreDeMes, pesosCortos, plural } from '@/components/dashboard/formato';
import { Tarjeta } from '@/components/ui/tarjeta';
import { cantidad, Cifra } from './cifra';
import { direccionDeMes } from './mes';

type Mes = ReporteMes['porMes'][number];

/** En curso se compara con los mismos días del mes anterior; cerrado, con ese mes completo. */
function comparado(datos: ReporteMes): { periodo: string; sinDatos: string } {
  if (datos.enCurso) {
    const periodo = mismosDiasDelMesAnterior(datos.hasta as FechaISO);
    return { periodo, sinDatos: `Sin cobros ${periodo}` };
  }
  const periodo = nombreDeMes(mismoDiaDelMesAnterior(datos.mes as FechaISO));
  return { periodo, sinDatos: `Sin cobros en ${periodo}` };
}

/** Un mes del gráfico: enlace si la página lo ofrece; si no, solo se puede leer su monto. */
function Columna({
  mes,
  techo,
  elegido,
  destino,
  globo,
}: Readonly<{
  mes: Mes;
  techo: number;
  elegido: boolean;
  destino: string | null;
  globo: string;
}>) {
  const nombre = nombreDeMes(mes.mes);
  const monto = formatearPesos(mes.monto);
  const color = elegido ? 'bg-solido-por-vencer' : 'bg-brand-accent group-hover:bg-intenso-suave';
  const dibujo = (
    <DibujoColumna
      alto={`${(mes.monto / techo) * 100}%`}
      barra={`max-w-11 ${color}`}
      // A la vista, solo el mes elegido y el más alto.
      etiqueta={elegido || mes.monto === techo ? pesosCortos(mes.monto) : null}
      claseEtiqueta="whitespace-nowrap text-white"
      globo={globo}
    >
      <span className="block text-menu-atenuado">{nombre}</span>
      <span className="cifras block font-semibold">{monto}</span>
    </DibujoColumna>
  );
  const etiqueta = `${nombre}: ${monto}`;
  if (destino === null) {
    return (
      <button type="button" aria-label={etiqueta} className={CLASE_COLUMNA}>
        {dibujo}
      </button>
    );
  }
  return (
    <Link
      href={destino}
      scroll={false}
      aria-label={etiqueta}
      aria-current={elegido ? 'true' : undefined}
      className={CLASE_COLUMNA}
    >
      {dibujo}
    </Link>
  );
}

function SeisMeses({ porMes, meses }: Readonly<{ porMes: Mes[]; meses: string[] }>) {
  const mayor = Math.max(0, ...porMes.map((m) => m.monto));
  if (mayor === 0) {
    return (
      <p className="self-end rounded-control bg-white/10 p-4 text-sm">
        No hay pagos en estos seis meses.
      </p>
    );
  }
  const actual = meses[0] ?? '';
  return (
    <div className="min-w-0 self-end">
      <ul
        aria-label="Cobrado en los últimos seis meses"
        className="mt-6 flex h-44 gap-2 border-b border-white/30 sm:gap-3 xl:h-64"
      >
        {porMes.map((mes, i) => {
          const clave = mes.mes.slice(0, 7);
          return (
            <li key={mes.mes} className="h-full min-w-0 flex-1">
              <Columna
                mes={mes}
                techo={mayor}
                elegido={i === porMes.length - 1}
                destino={meses.includes(clave) ? direccionDeMes(clave, actual) : null}
                globo={alineacion(i, porMes.length)}
              />
            </li>
          );
        })}
      </ul>
      <div aria-hidden="true" className="mt-2 flex gap-2 text-center text-xs text-white sm:gap-3">
        {porMes.map((mes) => (
          <span key={mes.mes} className="min-w-0 flex-1">
            {mesCorto(mes.mes)}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Lo cobrado en el mes elegido y los seis meses que terminan en él. */
export function Cobrado({
  datos,
  meses,
  className = '',
}: Readonly<{ datos: ReporteMes; meses: string[]; className?: string }>) {
  const { periodo, sinDatos } = comparado(datos);
  const conPagos = datos.porMes.some((mes) => mes.monto > 0);
  return (
    <section
      className={`sobre-oscuro grid min-w-0 gap-4 rounded-tarjeta bg-brand-intenso p-4 text-white sm:p-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] ${className}`}
    >
      <div className="min-w-0">
        <h2 className="text-sm font-normal text-intenso-suave">
          Cobrado en {nombreDeMes(datos.mes)}
        </h2>
        <p className="cifras text-3xl font-bold break-words sm:text-4xl">
          {formatearPesos(datos.cobrado.monto)}
        </p>
        <p className="mt-1 text-sm text-intenso-suave">
          <Comparacion variacion={datos.cobrado.variacion} periodo={periodo} sinDatos={sinDatos} />
        </p>
        {conPagos && (
          <p className="mt-4 text-xs text-intenso-suave">
            Solo pagos no anulados. Toca un mes del gráfico para verlo.
          </p>
        )}
      </div>
      <SeisMeses porMes={datos.porMes} meses={meses} />
    </section>
  );
}

function notaAnulados(anulados: number): string {
  if (anulados === 0) return 'Sin pagos anulados';
  if (anulados === 1) return '1 anulado, no suma';
  return `${plural(anulados, 'anulado', 'anulados')}, no suman`;
}

/** Pagos, socios nuevos e ingresos del mes. */
export function TotalesDelMes({ datos }: Readonly<{ datos: ReporteMes }>) {
  const { asistencia } = datos;
  return (
    <Tarjeta className="flex min-w-0 flex-col justify-center divide-y divide-borde [&>*]:py-4 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
      <Cifra
        nombre="Pagos recibidos"
        valor={cantidad(datos.cobrado.pagos)}
        nota={notaAnulados(datos.cobrado.anulados)}
      />
      <Cifra
        nombre="Socios nuevos"
        valor={cantidad(datos.socios.nuevos)}
        nota="Ingresaron en el mes"
      />
      {asistencia !== null && (
        <Cifra
          nombre="Ingresos al gimnasio"
          valor={cantidad(asistencia.ingresos)}
          nota={`${asistencia.promedioPorDia} por día en promedio`}
        />
      )}
    </Tarjeta>
  );
}
