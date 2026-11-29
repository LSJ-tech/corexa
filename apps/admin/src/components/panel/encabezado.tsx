import type { UsuarioSesion } from '@corexa/shared';
import { Icono, TRAZOS } from '@/components/ui/icono';
import { MenuUsuario } from './menu-usuario';

const ROL_VISIBLE = {
  superadmin: 'Superadmin',
  admin: 'Administración',
  staff: 'Recepción',
} as const;

/** Barra superior: el gimnasio que se administra y la cuenta en uso. */
export function Encabezado({
  usuario,
  menuAbierto,
  alAbrirMenu,
  alCerrarSesion,
}: Readonly<{
  usuario: UsuarioSesion;
  menuAbierto: boolean;
  alAbrirMenu: () => void;
  alCerrarSesion: () => void;
}>) {
  return (
    <header className="flex min-h-14 items-center gap-3 border-b border-borde bg-white px-4 lg:px-8">
      <button
        type="button"
        className="-ml-2 flex size-11 shrink-0 items-center justify-center rounded-control text-text-titulo lg:hidden"
        aria-label="Abrir menú"
        aria-expanded={menuAbierto}
        onClick={alAbrirMenu}
      >
        <Icono trazo={TRAZOS.menu} className="size-6" />
      </button>
      <p className="min-w-0 flex-1 truncate text-sm">
        {usuario.gimnasio !== null && (
          <span className="font-semibold text-text-titulo">{usuario.gimnasio.nombre} · </span>
        )}
        <span className="text-text-muted">COREXA Gym</span>
      </p>
      <MenuUsuario
        nombre={usuario.nombre}
        rol={ROL_VISIBLE[usuario.rol]}
        alCerrarSesion={alCerrarSesion}
      />
    </header>
  );
}
