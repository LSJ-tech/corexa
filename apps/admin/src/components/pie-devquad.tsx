/** Quién está detrás del producto. Se muestra en las pantallas sin sesión. */
export function PieDevQuad() {
  return (
    <p className="mt-6 text-center text-sm text-text-strong">
      COREXA Gym, un producto de{' '}
      <a
        href="https://devquad.cl"
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-h-11 items-center font-semibold text-brand-primary hover:underline"
      >
        DevQuad
      </a>
    </p>
  );
}
