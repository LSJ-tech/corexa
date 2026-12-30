import { tienePermiso, type Permiso, type Rol, type UsuarioSesion } from '@corexa/shared';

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

/** Trazados SVG de cada entrada (24×24, solo contorno). */
const ICONOS = {
  dashboard: 'M3 13h8V3H3zM13 21h8V11h-8zM13 3v6h8V3zM3 21h8v-6H3z',
  socios:
    'M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-4 3-6 7-6s7 2 7 6M17 4a4 4 0 0 1 0 8M22 21c0-3-1.5-5-4-5.6',
  asistencia:
    'M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M3 10h18M8 2v4M16 2v4M9 15l2 2 4-4',
  importar: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  planes: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18',
  morosos: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v6M12 16.5v.5',
  usuarios: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21c0-4 4-6 8-6s8 2 8 6',
  configuracion:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
  gimnasios: 'M4 21V5l8-3 8 3v16M9 21v-5h6v5M9 9h.01M15 9h.01',
  reportes: 'M4 3v18h17M9 17v-5M14 17V7M19 17v-7',
  cobros: 'M3 6h18v12H3zM3 10h18M7 15h4',
  solicitudes:
    'M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2M9 14l2 2 4-4',
};

/** Solo se muestra con la función del plan o si queda algo por revisar (lo dice el servidor). */
export const RUTA_COBROS = '/cobros-en-linea';

type Entrada = [
  ruta: string,
  texto: string,
  grupo: GrupoMenu,
  icono: string,
  /** Basta con tener uno de estos permisos. */
  permiso: Permiso | readonly Permiso[],
];

/** Solo lo que ya existe: cada módulo nuevo se agrega al construirlo. */
const ENTRADAS: readonly Entrada[] = [
  ['/', 'Inicio', 'General', ICONOS.dashboard, 'socios.gestionar'],
  ['/socios', 'Socios', 'General', ICONOS.socios, 'socios.gestionar'],
  ['/asistencia', 'Asistencia', 'General', ICONOS.asistencia, 'asistencia.ver'],
  ['/socios/importar', 'Importar socios', 'General', ICONOS.importar, 'importaciones.ejecutar'],
  ['/planes', 'Planes', 'Gestión', ICONOS.planes, 'planes.ver'],
  ['/morosos', 'Morosos', 'Gestión', ICONOS.morosos, 'socios.gestionar'],
  ['/reportes', 'Reportes', 'Gestión', ICONOS.reportes, 'reportes.ver'],
  [
    '/solicitudes',
    'Solicitudes',
    'Gestión',
    ICONOS.solicitudes,
    ['solicitudes.crear', 'solicitudes.resolver'],
  ],
  [RUTA_COBROS, 'Cobros en línea', 'Gestión', ICONOS.cobros, 'cobro_en_linea.revisar'],
  ['/usuarios', 'Usuarios', 'Administración', ICONOS.usuarios, 'usuarios.gestionar'],
  [
    '/configuracion',
    'Configuración',
    'Administración',
    ICONOS.configuracion,
    'configuracion.gestionar',
  ],
  ['/suscripcion', 'Mi suscripción', 'Administración', ICONOS.planes, 'suscripcion.ver'],
  ['/gimnasios', 'Gimnasios', 'Administración', ICONOS.gimnasios, 'gimnasios.gestionar'],
  [
    '/planes-comerciales',
    'Planes comerciales',
    'Administración',
    ICONOS.planes,
    'plataforma.gestionar',
  ],
];

export const MENU: readonly ItemMenu[] = ENTRADAS.map(([ruta, texto, grupo, icono, permiso]) => ({
  ruta,
  texto,
  grupo,
  icono,
  visible: (rol) => [permiso].flat().some((uno) => tienePermiso(rol, uno)),
}));

/**
 * A dónde va cada usuario al entrar. Primero lo obligatorio; después la página que pidió sin
 * sesión (`destino`), solo si es una entrada del menú que su rol puede ver.
 */
export function rutaInicial(usuario: UsuarioSesion, destino?: string | null): string {
  if (usuario.debeCambiarPassword) return '/cambiar-password';
  if (usuario.terminosPendientes) return '/aceptar-terminos';
  const pedida = MENU.find((item) => item.ruta === destino && item.visible(usuario.rol));
  if (pedida !== undefined) return pedida.ruta;
  return usuario.rol === 'superadmin' ? '/gimnasios' : '/';
}
