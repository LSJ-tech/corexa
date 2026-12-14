'use client';

import { formatearPesos } from '@corexa/shared';
import { useState } from 'react';
import { Boton } from '@/components/ui/boton';
import { Selector } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { crearCobroDePago, PagoRechazado, TEXTO_SIN_CONEXION } from './pagar-api';

interface Props {
  codigo: string;
  periodosMaximo: number;
  precioPorPeriodo: number;
  etiqueta: string;
}

function textoDePeriodos(periodos: number): string {
  return periodos === 1 ? '1 mes' : `${String(periodos)} meses`;
}

/** Lo que debe el socio, cuántos meses paga (de 1 hasta lo que debe) y el botón hacia Mercado Pago. */
export function ResumenDeuda({
  codigo,
  periodosMaximo,
  precioPorPeriodo,
  etiqueta,
}: Readonly<Props>) {
  const [periodos, setPeriodos] = useState(periodosMaximo);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pagar() {
    if (enviando) return;
    setError(null);
    setEnviando(true);
    try {
      // Solo viaja cuántos meses: el monto lo calcula el servidor.
      const url = await crearCobroDePago(codigo, periodos);
      // Se sale a Mercado Pago: el botón queda ocupado mientras el navegador cambia de página.
      window.location.assign(url);
    } catch (error_) {
      setError(error_ instanceof PagoRechazado ? error_.message : TEXTO_SIN_CONEXION);
      setEnviando(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-lg font-semibold text-text-titulo">{etiqueta}</p>
      {periodosMaximo > 1 ? (
        <Selector
          etiqueta="¿Cuántos meses quieres pagar?"
          value={periodos}
          onChange={(e) => {
            setPeriodos(Number(e.target.value));
          }}
        >
          {Array.from({ length: periodosMaximo }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {textoDePeriodos(n)} · {formatearPesos(n * precioPorPeriodo)}
            </option>
          ))}
        </Selector>
      ) : null}
      <p className="rounded-control bg-surface px-4 py-3 text-center">
        <span className="block text-sm text-text-strong">Total a pagar</span>
        <span className="cifras text-3xl font-bold text-text-titulo">
          {formatearPesos(periodos * precioPorPeriodo)}
        </span>
      </p>
      <AlertaFormulario mensaje={error} />
      <Boton
        cargando={enviando}
        anchoCompleto
        onClick={() => {
          void pagar();
        }}
      >
        Pagar con Mercado Pago
      </Boton>
      <p className="text-center text-xs text-text-muted">
        Pagas directo en Mercado Pago, con tu tarjeta o cuenta. Corexa no ve tus datos de pago.
      </p>
    </div>
  );
}
