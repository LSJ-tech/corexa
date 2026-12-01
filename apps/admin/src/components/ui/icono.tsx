/** Ícono de línea (24×24). Siempre decorativo: lo acompaña un texto o una etiqueta. */
export function Icono({
  trazo,
  className = 'size-5',
}: Readonly<{ trazo: string; className?: string }>) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={trazo} />
    </svg>
  );
}

/** Trazados que se repiten fuera del menú. */
export const TRAZOS = {
  menu: 'M4 7h16M4 12h16M4 17h16',
  lupa: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4',
  mensaje: 'M20 12a8 8 0 0 1-11.8 7L4 20l1.1-4A8 8 0 1 1 20 12z',
  flecha: 'M9 6l6 6-6 6',
  abajo: 'M6 9l6 6 6-6',
  soporte: 'M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z',
  salir: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  reloj: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18',
  alerta: 'M12 8v5M12 16.5v.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18',
  triangulo: 'M12 4l9 16H3zM12 10v4M12 17v.01',
  congelado: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9',
  guion: 'M6 12h12',
} as const;
