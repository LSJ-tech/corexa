'use client';

import { formatearPesos } from '@corexa/shared';
import { useState } from 'react';
import { alineacion, CLASE_COLUMNA, DibujoColumna } from '@/components/dashboard/columna';
import { Boton } from '@/components/ui/boton';

export interface FilaHorizontal {
  /** Se muestra tal cual. Puede repetirse: dos planes pueden llamarse igual. */
  nombre: string;
  detalle?: string;
  /** Pesos o, con `formato`, una cantidad. */
  monto: number;
}

const COLUMNAS =
  'grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_6rem] items-center gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_7rem]';

/** Cada fila con una clave propia, aunque otra se llame igual. */
function conClave(filas: FilaHorizontal[]) {
  const veces = new Map<string, number>();
  return filas.map((fila) => {
    const vez = veces.get(fila.nombre) ?? 0;
    veces.set(fila.nombre, vez + 1);
    return { ...fila, clave: `${String(vez)} ${fila.nombre}` };
  });
}

/** Montos o cantidades por categoría, de mayor a menor. Con `limite`, el resto con "Ver todos". */
export function BarrasHorizontales({
  etiqueta,
  filas,
  limite,
  formato = formatearPesos,
}: Readonly<{
  etiqueta: string;
  filas: FilaHorizontal[];
  limite?: number;
  formato?: (valor: number) => string;
}>) {
  const [todas, setTodas] = useState(false);
  const mayor = Math.max(1, ...filas.map((f) => f.monto));
  const hayMas = limite !== undefined && filas.length > limite && !todas;
  const visibles = conClave(hayMas ? filas.slice(0, limite) : filas);
  return (
    <>
      <ul aria-label={etiqueta} className="flex flex-col gap-2">
        {visibles.map((fila) => (
          <li key={fila.clave} className={`min-h-9 ${COLUMNAS}`}>
            <span className="min-w-0 text-sm leading-tight break-words text-text-titulo">
              {fila.nombre}
              {fila.detalle !== undefined && (
                <span className="block text-xs text-text-muted">{fila.detalle}</span>
              )}
            </span>
            <span aria-hidden="true" className="min-w-0">
              <span
                className="block h-5 rounded-r bg-grafico"
                style={{ width: `${(fila.monto / mayor) * 100}%` }}
              />
            </span>
            <span className="cifras text-right text-sm font-semibold text-text-titulo">
              {formato(fila.monto)}
            </span>
          </li>
        ))}
      </ul>
      {hayMas && (
        <Boton
          variante="fantasma"
          className="mt-2"
          onClick={() => {
            setTodas(true);
          }}
        >
          Ver todos
        </Boton>
      )}
    </>
  );
}

export interface DatoVertical {
  /** Lo que va en el eje: "19 h". */
  eje: string;
  valor: number;
  /** Lo que se lee sobre la barra: "19 h: 12,1". */
  texto: string;
  /** Para lectores de pantalla: "19 horas: 12,1 ingresos en promedio". */
  descripcion: string;
}

/** Con más columnas que esto, en el eje va una de cada dos. */
const MAXIMO_EN_EL_EJE = 10;

/** Columnas sobre una línea base; a la vista, el valor de la mayor y los demás al tocarlas. */
export function BarrasVerticales({
  etiqueta,
  datos,
}: Readonly<{ etiqueta: string; datos: DatoVertical[] }>) {
  const mayor = Math.max(0, ...datos.map((d) => d.valor));
  const primeraMayor = datos.findIndex((d) => d.valor === mayor);
  const cada = datos.length > MAXIMO_EN_EL_EJE ? 2 : 1;
  return (
    <div className="pt-6">
      <ul aria-label={etiqueta} className="flex h-44 gap-0.5 border-b border-borde sm:gap-2">
        {datos.map((dato, i) => (
          <li key={dato.eje} className="h-full min-w-0 flex-1">
            <button type="button" aria-label={dato.descripcion} className={CLASE_COLUMNA}>
              <DibujoColumna
                // Un promedio puede redondear a 0 en todas: sin esto el alto no sería un número.
                alto={`${(dato.valor / (mayor || 1)) * 100}%`}
                barra="max-w-6 bg-grafico"
                etiqueta={i === primeraMayor ? dato.texto : null}
                claseEtiqueta={`whitespace-nowrap text-text-titulo ${alineacion(i, datos.length)}`}
                globo={alineacion(i, datos.length)}
              >
                <span className="cifras block font-semibold">{dato.texto}</span>
              </DibujoColumna>
            </button>
          </li>
        ))}
      </ul>
      <div aria-hidden="true" className="mt-2 flex gap-0.5 text-xs text-text-muted sm:gap-2">
        {datos.map((dato, i) => (
          <span key={dato.eje} className="flex min-w-0 flex-1 justify-center whitespace-nowrap">
            {i % cada === 0 ? dato.eje : ''}
          </span>
        ))}
      </div>
    </div>
  );
}
