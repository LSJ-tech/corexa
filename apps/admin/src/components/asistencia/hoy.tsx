'use client';

import { esquemaIngresosDeHoy } from '@corexa/shared';
import Link from 'next/link';
import { EtiquetaAlerta } from '@/components/asistencia/alerta';
import { Boton } from '@/components/ui/boton';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { CLASE_FILA_ENLACE, CLASE_LISTA } from '@/components/ui/lista';
import { pedir } from '@/lib/api';
import { horaChile, TEXTO_ORIGEN } from '@/lib/formato-asistencia';
import { useConsulta } from '@/lib/usar-consulta';

/** Ingresos del día, del más reciente al más antiguo. */
export function IngresosDeHoy({ soloConAlerta }: Readonly<{ soloConAlerta: boolean }>) {
  const { datos, error, cargando, recargar } = useConsulta(
    () =>
      pedir(`/v1/asistencia/hoy${soloConAlerta ? '?alerta=si' : ''}`, {
        esquema: esquemaIngresosDeHoy,
      }),
    `hoy-${String(soloConAlerta)}`,
  );

  if (cargando) return <Esqueleto filas={5} />;
  if (error !== null) return <ErrorCarga mensaje={error.message} reintentar={recargar} />;
  if (datos === null) return null;

  const total = datos.ingresos.length;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-strong">
          {total} {total === 1 ? 'ingreso' : 'ingresos'}
          {soloConAlerta ? ' con alerta' : ''} hoy
          {soloConAlerta && (
            <>
              {' · '}
              <Link href="/asistencia" className="font-semibold text-brand-primary">
                Ver todos
              </Link>
            </>
          )}
        </p>
        <Boton variante="secundario" onClick={recargar}>
          Actualizar
        </Boton>
      </div>
      {total === 0 ? (
        <EstadoVacio titulo="Todavía no hay ingresos" />
      ) : (
        <ul className={CLASE_LISTA}>
          {datos.ingresos.map((ingreso) => (
            <li key={ingreso.id}>
              <Link
                href={`/socios/${ingreso.socioId}`}
                className={`flex items-center gap-4 ${CLASE_FILA_ENLACE}`}
              >
                <span className="cifras w-14 shrink-0 font-bold text-text-titulo">
                  {horaChile(ingreso.registradoEn)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-text-titulo">
                    {ingreso.nombre} {ingreso.apellido}
                  </span>
                  <span className="text-sm text-text-muted">{TEXTO_ORIGEN[ingreso.origen]}</span>
                </span>
                <EtiquetaAlerta alerta={ingreso.alerta} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
