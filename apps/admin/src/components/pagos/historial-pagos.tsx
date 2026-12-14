'use client';

import {
  formatearFecha,
  formatearPesos,
  type FechaISO,
  type HistorialPagos,
  type MedioPago,
  type Pago,
} from '@corexa/shared';
import type { Ref } from 'react';
import { Boton } from '@/components/ui/boton';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { Tarjeta } from '@/components/ui/tarjeta';
import type { ErrorApi } from '@/lib/api';

export const TEXTO_MEDIO: Record<MedioPago, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
  link: 'Link de pago',
};

interface PropsHistorial {
  datos: HistorialPagos | null;
  error: ErrorApi | null;
  cargando: boolean;
  reintentar: () => void;
  /** Quien puede anular: muestra "Anular" en el único pago anulable. */
  puedeAnular: boolean;
  /** El entrenador no anula: pide la anulación al administrador. */
  puedePedirAnulacion?: boolean;
  alAnular: (pago: Pago) => void;
  /** Para devolver el foco al historial después de anular. */
  refTitulo: Ref<HTMLHeadingElement>;
}

function FilaPago({
  pago,
  alAnular,
  textoAnular,
}: Readonly<{ pago: Pago; alAnular: ((pago: Pago) => void) | null; textoAnular: string }>) {
  const fecha = formatearFecha(pago.fechaPago as FechaISO);
  const tachado = pago.anulado ? 'line-through' : '';
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className={`cifras flex flex-wrap gap-x-3 font-semibold text-text-titulo ${tachado}`}>
          <span>{fecha}</span>
          <span>{formatearPesos(pago.monto)}</span>
        </p>
        <p className={`text-sm break-words text-text-strong ${tachado}`}>
          {TEXTO_MEDIO[pago.medio]}
          {pago.referencia !== null && ` · ${pago.referencia}`}
        </p>
        <p className={`cifras text-sm text-text-strong ${tachado}`}>
          Vencimiento: {formatearFecha(pago.vencimientoAnterior as FechaISO)} →{' '}
          {formatearFecha(pago.vencimientoNuevo as FechaISO)}
        </p>
        <p className="text-sm text-text-muted">
          {pago.registradoPor === null
            ? 'Pago en línea · Mercado Pago'
            : `Registrado por ${pago.registradoPor.nombre}`}
        </p>
        {pago.anulado && (
          <p className="text-sm font-medium break-words text-estado-moroso">
            Anulado: {pago.motivoAnulacion}
          </p>
        )}
      </div>
      {alAnular !== null && (
        <Boton
          variante="secundario"
          className="self-start sm:self-center"
          aria-label={`${textoAnular === 'Anular' ? 'Anular el pago del' : 'Pedir la anulación del pago del'} ${fecha}`}
          onClick={() => {
            alAnular(pago);
          }}
        >
          {textoAnular}
        </Boton>
      )}
    </li>
  );
}

/** Pagos del socio, del más nuevo al más antiguo. */
export function HistorialDePagos({
  datos,
  error,
  cargando,
  reintentar,
  puedeAnular,
  puedePedirAnulacion = false,
  alAnular,
  refTitulo,
}: Readonly<PropsHistorial>) {
  const mostrarAccion = puedeAnular || puedePedirAnulacion;
  return (
    <Tarjeta>
      <h2 ref={refTitulo} tabIndex={-1} className="mb-3 text-lg font-bold">
        Historial de pagos
      </h2>
      {cargando && <Esqueleto filas={2} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={reintentar} />}
      {datos !== null && datos.pagos.length === 0 && (
        <EstadoVacio titulo="Aún no hay pagos registrados" />
      )}
      {datos !== null && datos.pagos.length > 0 && (
        <ul className="divide-y divide-borde">
          {datos.pagos.map((pago) => (
            <FilaPago
              key={pago.id}
              pago={pago}
              alAnular={mostrarAccion && pago.id === datos.idAnulable ? alAnular : null}
              textoAnular={puedeAnular ? 'Anular' : 'Pedir anulación'}
            />
          ))}
        </ul>
      )}
    </Tarjeta>
  );
}
