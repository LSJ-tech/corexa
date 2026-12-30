'use client';

import { mesesDeInforme, type FechaISO } from '@corexa/shared';
import { useState } from 'react';
import { nombreDeMes } from '@/components/dashboard/formato';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Selector } from '@/components/ui/campo';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { descargar, ErrorApi } from '@/lib/api';
import { guardarArchivo } from '@/lib/formato-asistencia';
import { useHoy } from '@/lib/usar-hoy';

const HOJAS = [
  {
    nombre: 'Resumen',
    detalle: 'Lo cobrado, comparado con el mes anterior, con gráficos.',
  },
  {
    nombre: 'Pagos',
    detalle: 'Todos los del mes, con filtros y total. Los anulados aparecen marcados y no suman.',
  },
  {
    nombre: 'Por cobrar',
    detalle: 'Quién debe, cuántas cuotas, cuánto y su teléfono.',
  },
  {
    nombre: 'Asistencia',
    detalle: 'Ingresos por día y por hora, y quién dejó de venir. Solo si registras la asistencia.',
  },
];

/** "Noviembre de 2026" para "2026-11". */
function textoMes(mes: string): string {
  const nombre = nombreDeMes(`${mes}-01` as FechaISO);
  return `${nombre.charAt(0).toUpperCase()}${nombre.slice(1)} de ${mes.slice(0, 4)}`;
}

/** Elige un mes y descarga su informe en Excel. La API exige el permiso. */
export function InformeDelMes() {
  const { avisar } = useAvisos();
  const meses = mesesDeInforme(useHoy());
  const actual = meses[0] ?? '';
  // Sin elegir, se sigue al mes en curso aunque la pantalla quede abierta al cambiar de mes.
  const [elegido, setElegido] = useState<string | null>(null);
  const mes = elegido ?? actual;
  const [descargando, setDescargando] = useState(false);

  async function exportar() {
    setDescargando(true);
    try {
      guardarArchivo(
        await descargar(`/v1/exportaciones/informe?mes=${mes}`),
        `informe-${mes}.xlsx`,
      );
    } catch (error_) {
      avisar(
        error_ instanceof ErrorApi ? error_.message : 'No se pudo descargar el archivo.',
        'error',
      );
    } finally {
      setDescargando(false);
    }
  }

  return (
    <Tarjeta className="flex max-w-xl flex-col gap-4">
      <TituloPanel titulo="Informe del mes" />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="sm:flex-1">
          <Selector
            etiqueta="Mes"
            value={mes}
            onChange={(e) => {
              setElegido(e.target.value);
            }}
          >
            {meses.map((opcion) => (
              <option key={opcion} value={opcion}>
                {opcion === actual ? `${textoMes(opcion)} (en curso)` : textoMes(opcion)}
              </option>
            ))}
          </Selector>
        </div>
        <Boton cargando={descargando} onClick={() => void exportar()}>
          Descargar informe
        </Boton>
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold text-text-titulo">Qué trae el Excel</h3>
        <ul className="flex flex-col gap-1.5 text-sm text-text-strong">
          {HOJAS.map((hoja) => (
            <li key={hoja.nombre}>
              <strong className="font-semibold text-text-titulo">{hoja.nombre}:</strong>{' '}
              {hoja.detalle}
            </li>
          ))}
        </ul>
      </div>
      <p className="text-sm text-text-muted">
        Pagos y asistencia son del mes que elijas. Socios activos, morosos y deuda son siempre los
        de hoy.
      </p>
    </Tarjeta>
  );
}
