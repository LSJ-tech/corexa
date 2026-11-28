import { tienePermiso, type Rol, type UsuarioSesion } from '@corexa/shared';

export const GRUPOS_MENU = ['General', 'Gestión', 'Administración'] as const;
export type GrupoMenu = (typeof GRUPOS_MENU)[number];

export interface ItemMenu {
  ruta: string;
  texto: string;
  grupo: GrupoMenu;
  /** Trazado SVG (24×24, solo contorno). */
  icono: string;
  visible: (rol: Rol) => boolean;
}

/** Solo lo que ya existe: cada módulo nuevo se agrega al construirlo. */
export const MENU: readonly ItemMenu[] = [
  {
    ruta: '/',
    texto: 'Dashboard',
    grupo: 'General',
    icono: 'M3 13h8V3H3zM13 21h8V11h-8zM13 3v6h8V3zM3 21h8v-6H3z',
    visible: (rol) => tienePermiso(rol, 'socios.gestionar'),
  },
  {
    ruta: '/socios',
    texto: 'Socios',
    grupo: 'General',
    icono:
      'M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-4 3-6 7-6s7 2 7 6M17 4a4 4 0 0 1 0 8M22 21c0-3-1.5-5-4-5.6',
    visible: (rol) => tienePermiso(rol, 'socios.gestionar'),
  },
  {
    ruta: '/asistencia',
    texto: 'Asistencia',
    grupo: 'General',
    icono:
      'M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M3 10h18M8 2v4M16 2v4M9 15l2 2 4-4',
    visible: (rol) => tienePermiso(rol, 'asistencia.ver'),
  },
  {
    ruta: '/socios/importar',
    texto: 'Importar socios',
    grupo: 'General',
    icono: 'M12 3v12M7 10l5 5 5-5M4 21h16',
    visible: (rol) => tienePermiso(rol, 'importaciones.ejecutar'),
  },
  {
    ruta: '/planes',
    texto: 'Planes',
    grupo: 'Gestión',
    icono: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18',
    visible: (rol) => tienePermiso(rol, 'planes.ver'),
  },
  {
    ruta: '/morosos',
    texto: 'Morosos',
    grupo: 'Gestión',
    icono: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v6M12 16.5v.5',
    visible: (rol) => tienePermiso(rol, 'socios.gestionar'),
  },
  {
    ruta: '/usuarios',
    texto: 'Usuarios',
    grupo: 'Administración',
    icono: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21c0-4 4-6 8-6s8 2 8 6',
    visible: (rol) => tienePermiso(rol, 'usuarios.gestionar'),
  },
  {
    ruta: '/configuracion',
    texto: 'Configuración',
    grupo: 'Administración',
    icono:
      'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
    visible: (rol) => tienePermiso(rol, 'configuracion.gestionar'),
  },
  {
    ruta: '/gimnasios',
    texto: 'Gimnasios',
    grupo: 'Administración',
    icono: 'M4 21V5l8-3 8 3v16M9 21v-5h6v5M9 9h.01M15 9h.01',
    visible: (rol) => tienePermiso(rol, 'gimnasios.gestionar'),
  },
];

/** A dónde va cada usuario al entrar. */
export function rutaInicial(usuario: UsuarioSesion): string {
  if (usuario.debeCambiarPassword) return '/cambiar-password';
  return usuario.rol === 'superadmin' ? '/gimnasios' : '/';
}
