import { tienePermiso, type UsuarioSesion } from '@corexa/shared';
import { BuscadorSocios } from './buscador-socios';
import { MenuUsuario } from './menu-usuario';

const ROL_VISIBLE = {
  superadmin: 'Superadmin',
  admin: 'Administración',
  staff: 'Recepción',
} as const;

/**
 * Barra superior: en computador, el buscador de socios; en celular, el gimnasio que se
 * administra (en computador va en el menú). Siempre, la cuenta en uso.
 */
export function Encabezado({
  usuario,
  alCerrarSesion,
}: Readonly<{ usuario: UsuarioSesion; alCerrarSesion: () => void }>) {
  const buscador = usuario.gimnasio !== null && tienePermiso(usuario.rol, 'socios.gestionar');
  return (
    <header className="flex min-h-14 items-center gap-3 border-b border-borde bg-white px-4 lg:min-h-16 lg:px-8">
      <p className="min-w-0 flex-1 truncate text-sm lg:hidden">
        {usuario.gimnasio !== null && (
          <span className="font-semibold text-text-titulo">{usuario.gimnasio.nombre} · </span>
        )}
        <span className="text-text-muted">Corexa Gym</span>
      </p>
      {buscador ? <BuscadorSocios /> : <span className="hidden flex-1 lg:block" />}
      <MenuUsuario
        nombre={usuario.nombre}
        rol={ROL_VISIBLE[usuario.rol]}
        alCerrarSesion={alCerrarSesion}
      />
    </header>
  );
}
