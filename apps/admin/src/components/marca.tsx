/**
 * Logotipo oficial (brand/*.svg, copiado sin redibujar a public/brand). Con `producto`
 * agrega "Gym" bajo la palabra "corexa".
 */
export function MarcaCorexa({
  producto = false,
  oscuro = false,
}: Readonly<{ producto?: boolean; oscuro?: boolean }>) {
  const archivo = oscuro ? 'corexa-logo-horizontal-oscuro' : 'corexa-logo-horizontal';
  return (
    <span className="inline-flex flex-col items-start leading-none">
      {/* eslint-disable-next-line @next/next/no-img-element -- SVG local: no hay nada que optimizar */}
      <img
        src={`/brand/${archivo}.svg`}
        alt={producto ? 'COREXA Gym' : 'COREXA'}
        width={152}
        height={56}
        // El archivo trae espacio libre a la derecha: se recorta para que quede centrado.
        className="h-14 w-38 object-cover object-left"
      />
      {producto && (
        <span
          aria-hidden="true"
          className={`-mt-3 pl-13 font-display text-xs font-bold tracking-[0.3em] uppercase ${
            oscuro ? 'text-brand-accent' : 'text-brand-primary'
          }`}
        >
          Gym
        </span>
      )}
    </span>
  );
}
