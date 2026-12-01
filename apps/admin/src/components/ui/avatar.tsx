/**
 * Fondos con texto blanco legible; cada persona conserva el suyo. Solo morados y grises:
 * el verde, el amarillo, el naranjo y el rojo significan estado de cobranza.
 */
const FONDOS = [
  'bg-brand-primary',
  'bg-brand-intenso',
  'bg-estado-neutro',
  'bg-brand-primary-hover',
  'bg-brand-deep',
];

function fondoDe(nombre: string): string {
  let suma = 0;
  for (const letra of nombre) suma += letra.codePointAt(0) ?? 0;
  return FONDOS[suma % FONDOS.length] ?? 'bg-brand-primary';
}

/** Iniciales de un socio. Es decorativo: el nombre siempre va escrito al lado. */
export function Avatar({
  nombre,
  apellido,
  className = 'size-9 text-xs',
}: Readonly<{ nombre: string; apellido: string; className?: string }>) {
  const completo = `${nombre} ${apellido}`;
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${fondoDe(completo)} ${className}`}
    >
      {`${nombre.charAt(0)}${apellido.charAt(0)}`.toUpperCase()}
    </span>
  );
}
