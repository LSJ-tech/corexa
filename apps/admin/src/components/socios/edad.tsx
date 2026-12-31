import {
  esMenorDeEdad,
  formatearFecha,
  hoyEnChile,
  textoEdad,
  type FechaISO,
} from '@corexa/shared';

/** "14-05-2011 · 15 años" y, si es menor, su etiqueta. */
export function NacimientoYEdad({ fecha }: Readonly<{ fecha: string }>) {
  const nacimiento = fecha as FechaISO;
  const hoy = hoyEnChile();
  return (
    <>
      {formatearFecha(nacimiento)} · {textoEdad(nacimiento, hoy)}
      {esMenorDeEdad(nacimiento, hoy) && (
        <>
          {' · '}
          <span className="inline-flex rounded-full bg-brand-tinte px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap text-brand-primary-hover">
            Menor de edad
          </span>
        </>
      )}
    </>
  );
}
