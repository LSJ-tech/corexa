import type { FilaPlataforma } from '@corexa/shared';
import { Icono, TRAZOS } from '@/components/ui/icono';

type Pasos = FilaPlataforma['pasos'];

/** Una barra con los pasos cumplidos. El detalle va en el texto, no en el color. */
export function BarraPuestaEnMarcha({ pasos }: Readonly<{ pasos: Pasos }>) {
  const cumplidos = pasos.filter((paso) => paso.cumplido).length;
  return (
    <div className="flex items-center gap-2 text-sm text-text-muted">
      <div
        role="img"
        aria-label={`Puesta en marcha: ${String(cumplidos)} de ${String(pasos.length)} pasos`}
        className="flex h-1.5 w-24 gap-0.5"
      >
        {pasos.map((paso) => (
          <span
            key={paso.clave}
            className={`h-full flex-1 rounded-full ${paso.cumplido ? 'bg-brand-primary' : 'bg-borde'}`}
          />
        ))}
      </div>
      <span className="cifras">
        {cumplidos} de {pasos.length}
      </span>
      <span>pasos de puesta en marcha</span>
    </div>
  );
}

/** Los pasos para que un gimnasio quede funcionando, cada uno con su estado. */
export function ListaPuestaEnMarcha({ pasos }: Readonly<{ pasos: Pasos }>) {
  return (
    <ul className="flex flex-col gap-2">
      {pasos.map((paso) => (
        <li key={paso.clave} className="flex items-start gap-2 text-sm">
          <span
            className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full ${
              paso.cumplido ? 'bg-solido-al-dia text-white' : 'border border-borde text-text-muted'
            }`}
          >
            <Icono trazo={paso.cumplido ? TRAZOS.check : TRAZOS.guion} className="size-3" />
          </span>
          <span className={paso.cumplido ? 'text-text-strong' : 'text-text-titulo'}>
            {paso.etiqueta}
            <span className="sr-only">{paso.cumplido ? ' (hecho)' : ' (pendiente)'}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
