'use client';

import {
  esquemaHistorialVencimientos,
  formatearFecha,
  hoyEnChile,
  type AjusteDeVencimiento,
  type FechaISO,
  type HistorialVencimientos,
} from '@corexa/shared';
import { useState } from 'react';
import { diaYMes } from '@/components/socios/ajuste-comun';
import { Boton } from '@/components/ui/boton';
import { ErrorCarga } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

/** Los cambios que se ven sin pedir "Ver todos". */
const VISIBLES = 3;

type Pendiente = HistorialVencimientos['pendientes'][number];

const fecha = (f: string) => formatearFecha(f as FechaISO);
const corta = (f: string) => diaYMes(f as FechaISO);

/** Lo que se pidió y aún no resuelve el administrador, o null si no se puede decir. */
function textoPendiente({ detalle }: Pendiente): string | null {
  if (detalle?.clase !== 'vencimiento') return null;
  const { opcion, desde, hasta, vencimientoDespues } = detalle;
  if (opcion === 'fecha') {
    return vencimientoDespues === null
      ? null
      : `cambiar el vencimiento al ${fecha(vencimientoDespues)}`;
  }
  if (desde === null) return null;
  if (opcion === 'congelar') return `congelar desde el ${fecha(desde)}`;
  return hasta === null ? null : `no cobrar del ${corta(desde)} al ${corta(hasta)}`;
}

function textoDelCambio(a: AjusteDeVencimiento): string {
  if (a.tipo !== 'correccion' && a.desde !== null && a.hasta !== null) {
    return `No se cobró del ${corta(a.desde)} al ${corta(a.hasta)}`;
  }
  return `Vencimiento cambiado del ${fecha(a.vencimientoAnterior)} al ${fecha(a.vencimientoNuevo)}`;
}

function quienes(a: AjusteDeVencimiento): string {
  return a.solicitadoPor === null
    ? `lo hizo ${a.registradoPor}`
    : `lo pidió ${a.solicitadoPor}, lo aprobó ${a.registradoPor}`;
}

function lineaDe(a: AjusteDeVencimiento): string {
  const cuando = formatearFecha(hoyEnChile(new Date(a.creadoEn)));
  return `${cuando} · ${textoDelCambio(a)} · ${a.motivo} · ${quienes(a)}`;
}

/** Bajo la membresía: lo que espera aprobación y lo que se ha movido sin un pago. */
export function Vencimientos({
  socioId,
  revision,
}: Readonly<{
  socioId: string;
  /** Cambia cuando hay que volver a leer: otro vencimiento, otro estado o un pedido nuevo. */
  revision: string;
}>) {
  const [todos, setTodos] = useState(false);
  const { datos, error, recargar } = useConsulta(
    () => pedir(`/v1/socios/${socioId}/vencimientos`, { esquema: esquemaHistorialVencimientos }),
    `vencimientos-${socioId}-${revision}`,
  );
  if (error !== null) {
    return (
      <div className="mt-3">
        <ErrorCarga mensaje={error.message} reintentar={recargar} />
      </div>
    );
  }
  const pendientes = (datos?.pendientes ?? []).flatMap((p) => {
    const texto = textoPendiente(p);
    return texto === null ? [] : [{ id: p.id, texto }];
  });
  const ajustes = datos?.ajustes ?? [];
  if (pendientes.length === 0 && ajustes.length === 0) return null;
  return (
    <div className="mt-4 flex flex-col gap-2 border-t border-borde pt-3 text-sm break-words">
      {pendientes.map((p) => (
        <p
          key={p.id}
          className="rounded-control bg-estado-por-vencer-fondo px-3 py-2 font-medium text-text-titulo"
        >
          Esperando aprobación: {p.texto}
        </p>
      ))}
      {ajustes.length > 0 && (
        <ul aria-label="Cambios de vencimiento" className="flex flex-col gap-1 text-text-strong">
          {(todos ? ajustes : ajustes.slice(0, VISIBLES)).map((a) => (
            <li key={a.id}>{lineaDe(a)}</li>
          ))}
        </ul>
      )}
      {!todos && ajustes.length > VISIBLES && (
        <div>
          <Boton
            variante="fantasma"
            onClick={() => {
              setTodos(true);
            }}
          >
            Ver todos
          </Boton>
        </div>
      )}
    </div>
  );
}
