import Link from 'next/link';
import { Icono } from '@/components/ui/icono';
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
          <div key={grupo} className="flex flex-col gap-0.5">
            <p className="px-3 pb-1 text-xs font-medium text-menu-atenuado/65">{grupo}</p>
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
  // El activo se marca con una barra en el borde del menú, además del fondo y el ícono.
  const estado = activo
    ? 'bg-white/8 text-white before:absolute before:inset-y-2.5 before:-left-3 before:w-[3px] before:rounded-r-full before:bg-brand-accent'
    : 'text-menu-atenuado hover:bg-white/5 hover:text-white';
  return (
    <Link
      href={item.ruta}
      aria-current={activo ? 'page' : undefined}
      onClick={alElegir}
      className={`relative flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium transition-colors ${estado}`}
    >
      <Icono trazo={item.icono} className={`size-[18px] ${activo ? 'text-brand-accent' : ''}`} />
      {item.texto}
    </Link>
  );
}
