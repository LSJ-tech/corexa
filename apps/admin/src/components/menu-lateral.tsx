import Link from 'next/link';
import { GRUPOS_MENU, type ItemMenu } from '@/lib/navegacion';

/** Menú agrupado del panel. Un grupo sin elementos visibles no se muestra. */
export function MenuLateral({
  items,
  rutaActiva,
  alElegir,
}: Readonly<{ items: readonly ItemMenu[]; rutaActiva: string | undefined; alElegir: () => void }>) {
  return (
    <nav aria-label="Principal" className="flex flex-col gap-5">
      {GRUPOS_MENU.map((grupo) => {
        const delGrupo = items.filter((item) => item.grupo === grupo);
        if (delGrupo.length === 0) return null;
        return (
          <div key={grupo} className="flex flex-col gap-1">
            <p className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-menu-atenuado/70 uppercase">
              {grupo}
            </p>
            {delGrupo.map((item) => (
              <EnlaceMenu
                key={item.ruta}
                item={item}
                activo={item.ruta === rutaActiva}
                alElegir={alElegir}
              />
            ))}
          </div>
        );
      })}
    </nav>
  );
}

function EnlaceMenu({
  item,
  activo,
  alElegir,
}: Readonly<{ item: ItemMenu; activo: boolean; alElegir: () => void }>) {
  const colores = activo
    ? 'bg-white/10 text-white'
    : 'text-menu-atenuado hover:bg-white/5 hover:text-white';
  return (
    <Link
      href={item.ruta}
      aria-current={activo ? 'page' : undefined}
      onClick={alElegir}
      className={`flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium transition-colors ${colores}`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className={`size-[18px] shrink-0 ${activo ? 'text-brand-accent' : ''}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={item.icono} />
      </svg>
      {item.texto}
    </Link>
  );
}
