import { tienePermiso, type Rol, type UsuarioSesion } from '@corexa/shared';

export interface ItemMenu {
  ruta: string;
  texto: string;
  visible: (rol: Rol) => boolean;
}

/** Solo lo que ya existe: la sección Pagos llega en un sprint siguiente. */
export const MENU: readonly ItemMenu[] = [
  { ruta: '/', texto: 'Dashboard', visible: (rol) => tienePermiso(rol, 'socios.gestionar') },
  { ruta: '/socios', texto: 'Socios', visible: (rol) => tienePermiso(rol, 'socios.gestionar') },
  { ruta: '/planes', texto: 'Planes', visible: (rol) => tienePermiso(rol, 'planes.ver') },
  { ruta: '/morosos', texto: 'Morosos', visible: (rol) => tienePermiso(rol, 'socios.gestionar') },
  {
    ruta: '/socios/importar',
    texto: 'Importar socios',
    visible: (rol) => tienePermiso(rol, 'importaciones.ejecutar'),
  },
  {
    ruta: '/usuarios',
    texto: 'Usuarios',
    visible: (rol) => tienePermiso(rol, 'usuarios.gestionar'),
  },
  {
    ruta: '/configuracion',
    texto: 'Configuración',
    visible: (rol) => tienePermiso(rol, 'configuracion.gestionar'),
  },
  {
    ruta: '/gimnasios',
    texto: 'Gimnasios',
    visible: (rol) => tienePermiso(rol, 'gimnasios.gestionar'),
  },
];

/** A dónde va cada usuario al entrar. */
export function rutaInicial(usuario: UsuarioSesion): string {
  if (usuario.debeCambiarPassword) return '/cambiar-password';
  return usuario.rol === 'superadmin' ? '/gimnasios' : '/';
}
