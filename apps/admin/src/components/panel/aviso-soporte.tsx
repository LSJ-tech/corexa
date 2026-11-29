import { Icono, TRAZOS } from '@/components/ui/icono';

/**
 * Franja de modo soporte: se reconoce a la vista sin parecer un error, y la salida queda
 * siempre a mano (va junto al encabezado fijo).
 */
export function AvisoSoporte({
  gimnasio,
  alSalir,
}: Readonly<{ gimnasio: string; alSalir: () => void }>) {
  return (
    <output className="sobre-oscuro flex flex-wrap items-center justify-between gap-x-4 bg-brand-deep px-4 text-sm text-white lg:px-8">
      <span className="flex min-h-11 items-center gap-2 font-medium">
        <Icono trazo={TRAZOS.soporte} className="size-4 text-brand-accent" />
        <span>Estás en {gimnasio} como soporte</span>
      </span>
      <button
        type="button"
        className="min-h-11 rounded-control font-semibold text-brand-accent hover:text-white"
        onClick={alSalir}
      >
        Salir del soporte
      </button>
    </output>
  );
}
