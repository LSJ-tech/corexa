/**
 * Nombre de la marca en texto. Los logotipos oficiales (brand/*.svg) aún no están en el
 * repositorio y no se crean ni se redibujan aquí: cuando lleguen, este componente debe
 * mostrar corexa-logo-horizontal.svg (fondo claro) o su versión para fondo oscuro.
 */
export function MarcaCorexa({
  producto = false,
  oscuro = false,
}: Readonly<{ producto?: boolean; oscuro?: boolean }>) {
  return (
    <span className="inline-flex items-baseline gap-1.5 font-display font-extrabold tracking-tight">
      <span className={oscuro ? 'text-white' : 'text-brand-deep'}>COREXA</span>
      {producto && (
        <span
          className={
            oscuro ? 'font-semibold text-brand-accent' : 'font-semibold text-brand-primary'
          }
        >
          Gym
        </span>
      )}
    </span>
  );
}
