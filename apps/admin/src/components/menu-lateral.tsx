import Link from 'next/link';
import { useId } from 'react';
import { Icono } from '@/components/ui/icono';
import { GRUPOS_MENU, type ItemMenu } from '@/lib/navegacion';

/** Menú agrupado del panel. Un grupo sin elementos visibles no se muestra. */
export function MenuLateral({
  items,
  rutaActiva,
  alElegir,
  morosos = 0,
}: Readonly<{
  items: readonly ItemMenu[];
  rutaActiva: string | undefined;
  alElegir: () => void;
  /** Cantidad que se muestra junto a "Morosos". */
  morosos?: number;
}>) {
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
                cantidad={item.ruta === '/morosos' ? morosos : 0}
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
  cantidad,
}: Readonly<{ item: ItemMenu; activo: boolean; alElegir: () => void; cantidad: number }>) {
  // El número es una descripción: el enlace se sigue llamando "Morosos".
  const idCantidad = useId();
  // El activo se marca lleno, además de aria-current.
  const estado = activo
    ? 'bg-brand-primary font-semibold text-white'
    : 'text-menu-atenuado hover:bg-white/5 hover:text-white';
  return (
    <Link
      href={item.ruta}
      aria-current={activo ? 'page' : undefined}
      onClick={alElegir}
      aria-describedby={cantidad > 0 ? idCantidad : undefined}
      className={`relative flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium transition-colors ${estado}`}
    >
      <Icono trazo={item.icono} className="size-[18px]" />
      {item.texto}
      {cantidad > 0 && (
        <span
          aria-hidden="true"
          className="cifras ml-auto rounded-full bg-solido-moroso px-2 text-xs font-semibold text-white"
        >
          {cantidad}
        </span>
      )}
      {cantidad > 0 && (
        <span id={idCantidad} hidden>
          {cantidad} con el pago atrasado
        </span>
      )}
    </Link>
  );
}
