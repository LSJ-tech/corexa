'use client';

import {
  esquemaReporteAsistencia,
  formatearFecha,
  hoyEnChile,
  sumarDias,
  type FechaISO,
  type ReporteAsistencia,
} from '@corexa/shared';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { EtiquetaAlerta } from '@/components/asistencia/alerta';
import { AsistenciaPorPlan } from '@/components/asistencia/por-plan';
import { useAvisos } from '@/components/ui/avisos';
import { Boton, clasesBoton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta } from '@/components/ui/tarjeta';
import { descargar, ErrorApi, pedir } from '@/lib/api';
import { guardarArchivo, horaChile } from '@/lib/formato-asistencia';
import { useConsulta } from '@/lib/usar-consulta';

const FILAS_VISIBLES = 15;
const dia = (fecha: string) => formatearFecha(fecha as FechaISO);

/** Barras verticales con la descripción completa para lectores de pantalla. */
function Barras({
  titulo,
  datos,
}: Readonly<{ titulo: string; datos: { etiqueta: string; valor: number }[] }>) {
  const mayor = Math.max(0, ...datos.map((d) => d.valor));
  const cada = Math.ceil(datos.length / 12);
  // Sin datos se dice, en vez de dibujar un gráfico vacío.
  if (mayor === 0) {
    return (
      <Tarjeta className="min-w-0">
        <h2 className="mb-3 text-base font-bold">{titulo}</h2>
        <p className="text-sm text-text-strong">Sin ingresos en estas fechas.</p>
      </Tarjeta>
    );
  }
  const valores = datos.map((d) => [d.etiqueta, d.valor].join(': ')).join('; ');
  return (
    <Tarjeta className="min-w-0">
      <h2 className="mb-3 text-base font-bold">{titulo}</h2>
      <div
        role="img"
        aria-label={`${titulo}. ${valores}`}
        className="flex h-40 items-end gap-0.5 border-b border-borde"
      >
        {datos.map((d) => (
          <div
            key={d.etiqueta}
            title={`${d.etiqueta}: ${String(d.valor)}`}
            className="min-w-0 flex-1 rounded-t bg-brand-primary"
            style={{ height: `${String(Math.round((d.valor / mayor) * 100))}%` }}
          />
        ))}
      </div>
      <div aria-hidden="true" className="mt-1 flex gap-0.5 text-[10px] text-text-strong">
        {datos.map((d, i) => (
          <span key={d.etiqueta} className="min-w-0 flex-1 overflow-visible whitespace-nowrap">
            {i % cada === 0 ? d.etiqueta : ''}
          </span>
        ))}
      </div>
      <p className="mt-2 text-xs text-text-strong">Máximo: {String(mayor).replace('.', ',')}</p>
    </Tarjeta>
  );
}

function Lista({
  titulo,
  vacio,
  filas,
}: Readonly<{
  titulo: string;
  vacio: string;
  filas: { clave: string; socioId: string; nombre: string; detalle: ReactNode }[];
}>) {
  const [todas, setTodas] = useState(false);
  const visibles = todas ? filas : filas.slice(0, FILAS_VISIBLES);
  return (
    <Tarjeta className="min-w-0">
      <h2 className="mb-3 text-base font-bold">
        {titulo} ({filas.length})
      </h2>
      {filas.length === 0 && <p className="text-sm text-text-strong">{vacio}</p>}
      <ul className="divide-y divide-borde">
        {visibles.map((fila) => (
          <li key={fila.clave}>
            <Link
              href={`/socios/${fila.socioId}`}
              className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm"
            >
              <span className="truncate font-semibold text-text-titulo">{fila.nombre}</span>
              <span className="cifras shrink-0 text-text-strong">{fila.detalle}</span>
            </Link>
          </li>
        ))}
      </ul>
      {filas.length > FILAS_VISIBLES && !todas && (
        <Boton
          variante="fantasma"
          onClick={() => {
            setTodas(true);
          }}
        >
          Ver todos
        </Boton>
      )}
    </Tarjeta>
  );
}

/** Con la lista de rescate encendida, quienes dejaron de venir se ven allí (una sola regla). */
function EnlaceRescate() {
  return (
    <Tarjeta className="flex min-w-0 flex-col items-start gap-3">
      <h2 className="text-base font-bold">Dejaron de venir</h2>
      <p className="text-sm text-text-strong">
        En Rescate ves a quienes llevan 7 días o más sin venir y puedes escribirles.
      </p>
      <Link href="/asistencia?vista=rescate" className={clasesBoton('secundario')}>
        Ir a Rescate
      </Link>
    </Tarjeta>
  );
}

function Contenido({ r, conRescate }: Readonly<{ r: ReporteAsistencia; conRescate: boolean }>) {
  const conIngresos = r.porHora.filter((h) => h.promedio > 0).map((h) => h.hora);
  // De 6 a 22 horas, o más si hubo ingresos fuera de ese horario.
  const desde = Math.min(6, ...conIngresos);
  const hasta = Math.max(22, ...conIngresos);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Barras
        titulo="Ingresos por día"
        datos={r.porDia.map((d) => ({ etiqueta: dia(d.fecha).slice(0, 5), valor: d.ingresos }))}
      />
      <Barras
        titulo="Promedio de ingresos por hora"
        datos={r.porHora
          .slice(desde, hasta + 1)
          .map((h) => ({ etiqueta: `${String(h.hora)} h`, valor: h.promedio }))}
      />
      <AsistenciaPorPlan filas={r.porPlan} />
      {conRescate ? (
        <EnlaceRescate />
      ) : (
        <Lista
          titulo="Dejaron de venir (15 días o más)"
          vacio="Nadie lleva 15 días sin venir."
          filas={r.sinVenir.map((s) => ({
            clave: s.socioId,
            socioId: s.socioId,
            nombre: `${s.nombre} ${s.apellido}`,
            detalle: s.ultima === null ? 'Sin visitas' : `Última: ${dia(s.ultima)}`,
          }))}
        />
      )}
      <Lista
        titulo="Excedieron su plan"
        vacio="Nadie vino más veces de las que cubre su plan."
        filas={r.excedieron.map((e) => ({
          // Con un cambio de plan puede haber dos filas de la misma semana, con máximos distintos.
          clave: `${e.socioId}-${e.semana}-${String(e.maximo)}`,
          socioId: e.socioId,
          nombre: `${e.nombre} ${e.apellido}`,
          detalle: `Semana del ${dia(e.semana).slice(0, 5)}: ${String(e.dias)} de ${String(e.maximo)}`,
        }))}
      />
      <Lista
        titulo={`Visitas por socio, promedio ${String(r.frecuencia.promedio).replace('.', ',')}`}
        vacio="Sin visitas en estas fechas."
        filas={r.frecuencia.socios.map((s) => ({
          clave: s.socioId,
          socioId: s.socioId,
          nombre: `${s.nombre} ${s.apellido}`,
          detalle: `${String(s.visitas)} ${s.visitas === 1 ? 'visita' : 'visitas'}`,
        }))}
      />
      <Lista
        titulo="Ingresos con alerta"
        vacio="Sin alertas en estas fechas."
        filas={r.conAlerta.map((a) => ({
          clave: a.id,
          socioId: a.socioId,
          nombre: `${a.nombre} ${a.apellido}`,
          detalle: (
            <>
              {dia(a.fecha)} {horaChile(a.registradoEn)} <EtiquetaAlerta alerta={a.alerta} />
            </>
          ),
        }))}
      />
    </div>
  );
}

/** Reportes de asistencia de un rango de fechas, con descarga en Excel. */
export function Reportes({ conRescate }: Readonly<{ conRescate: boolean }>) {
  const { avisar } = useAvisos();
  const hoy = hoyEnChile();
  const [desde, setDesde] = useState<string>(sumarDias(hoy, -29));
  const [hasta, setHasta] = useState<string>(hoy);
  const consulta = `desde=${desde}&hasta=${hasta}`;
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(`/v1/asistencia/reportes?${consulta}`, { esquema: esquemaReporteAsistencia }),
    consulta,
  );

  async function exportar() {
    try {
      guardarArchivo(
        await descargar(`/v1/exportaciones/asistencia?${consulta}`),
        `asistencia-${desde}-${hasta}.xlsx`,
      );
    } catch (error_) {
      avisar(
        error_ instanceof ErrorApi ? error_.message : 'No se pudo descargar el archivo.',
        'error',
      );
    }
  }

  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-[12rem_12rem_auto] sm:items-end">
        <Entrada
          etiqueta="Desde"
          type="date"
          value={desde}
          max={hasta}
          onChange={(e) => {
            setDesde(e.target.value);
          }}
        />
        <Entrada
          etiqueta="Hasta"
          type="date"
          value={hasta}
          min={desde}
          onChange={(e) => {
            setHasta(e.target.value);
          }}
        />
        <Boton variante="secundario" className="justify-self-start" onClick={() => void exportar()}>
          Descargar Excel
        </Boton>
      </div>
      {cargando && <Esqueleto filas={5} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && <Contenido r={datos} conRescate={conRescate} />}
    </>
  );
}
