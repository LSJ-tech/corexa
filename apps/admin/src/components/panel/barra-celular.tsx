import Link from 'next/link';
import { Icono, TRAZOS } from '@/components/ui/icono';
import type { ItemMenu } from '@/lib/navegacion';

/** Lo que se usa a diario en el celular; el resto está en "Más". */
const ACCESOS = new Set(['/', '/socios', '/asistencia']);

const ACCESO =
  'flex min-h-16 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium focus-visible:-outline-offset-2';

/** Barra inferior del panel en el celular. */
export function BarraCelular({
  items,
  rutaActiva,
  menuAbierto,
  alAbrirMenu,
}: Readonly<{
  items: readonly ItemMenu[];
  rutaActiva: string | undefined;
  menuAbierto: boolean;
  alAbrirMenu: () => void;
}>) {
  return (
    <nav
      aria-label="Accesos rápidos"
      className="sobre-oscuro fixed inset-x-0 bottom-0 z-30 flex bg-brand-deep pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden"
    >
      {items
        .filter((item) => ACCESOS.has(item.ruta))
        .map((item) => {
          const activo = item.ruta === rutaActiva;
          return (
            <Link
              key={item.ruta}
              href={item.ruta}
              aria-current={activo ? 'page' : undefined}
              className={`${ACCESO} ${activo ? 'font-semibold text-brand-accent' : 'text-menu-atenuado'}`}
            >
              <Icono trazo={item.icono} className="size-5" />
              {item.texto}
            </Link>
          );
        })}
      <button
        type="button"
        aria-expanded={menuAbierto}
        onClick={alAbrirMenu}
        className={`${ACCESO} text-menu-atenuado`}
      >
        <Icono trazo={TRAZOS.menu} className="size-5" />
        Más
      </button>
    </nav>
  );
}
