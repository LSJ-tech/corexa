'use client';

import { formatearRut, textoCoincidencias, type EnvioDatos } from '@corexa/shared';
import Link from 'next/link';
import { Boton, clasesBoton } from '@/components/ui/boton';
import { CLASE_LISTA } from '@/components/ui/lista';

/** Lo que distingue a un socio parecido: su RUT, su plan y si está inactivo. */
function detalleDe(socio: EnvioDatos['parecidos'][number]): string {
  const rut = socio.rut === null ? 'RUT pendiente' : formatearRut(socio.rut);
  const inactivo = socio.activo ? '' : ' · Inactivo';
  return `${rut} · ${socio.plan ?? 'Sin plan'}${inactivo}`;
}

/**
 * Sin ficha elegida: quién se le parece, por si es alguno de ellos, y el camino para inscribirlo.
 * En la dirección van solo ids, nunca datos de la persona.
 */
export function SinFicha({
  envio,
  descartadas,
  motivo,
  alElegir,
}: Readonly<{
  envio: EnvioDatos;
  /** Las fichas que recepción ya dijo que no son. */
  descartadas: string[];
  /** Si todavía no se puede inscribir, el id del texto que lo explica. */
  motivo?: string;
  alElegir: (id: string) => void;
}>) {
  const parecidos = envio.parecidos.filter((socio) => !descartadas.includes(socio.id));
  const hay = parecidos.length > 0;
  // Si había parecidos, ya respondió que es otra persona: "Nuevo socio" no vuelve a preguntar. La
  // respuesta vale para la versión del envío que se vio.
  const otra = envio.parecidos.length > 0 ? `&otra=${String(envio.veces)}` : '';
  const crear = hay ? 'Es otra persona: crear como socio nuevo' : 'Crear como socio nuevo';

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text-strong">
        {hay
          ? 'No hay ningún socio con ese RUT. ¿Es alguna de estas personas?'
          : 'No hay ningún socio con ese RUT.'}
      </p>
      {hay && (
        <ul aria-label="Personas parecidas" className={CLASE_LISTA}>
          {parecidos.map((socio) => (
            <li
              key={socio.id}
              className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-col">
                <span className="font-semibold text-text-titulo">
                  {socio.nombre} {socio.apellido}
                </span>
                <span className="cifras text-sm text-text-muted">{detalleDe(socio)}</span>
                <span className="text-sm text-text-strong">
                  Coincide: {textoCoincidencias(socio.coincide)}
                </span>
              </div>
              <Boton
                variante="secundario"
                className="self-start sm:self-auto"
                onClick={() => {
                  alElegir(socio.id);
                }}
              >
                <span>Es esta persona</span>
                <span className="sr-only">
                  : {socio.nombre} {socio.apellido}
                </span>
              </Boton>
            </li>
          ))}
        </ul>
      )}
      {motivo === undefined ? (
        <Link
          href={`/socios/nuevo?envio=${envio.id}${otra}`}
          className={clasesBoton('secundario', 'self-start py-2')}
        >
          {crear}
        </Link>
      ) : (
        <Boton variante="secundario" className="self-start py-2" disabled aria-describedby={motivo}>
          {crear}
        </Boton>
      )}
    </div>
  );
}
