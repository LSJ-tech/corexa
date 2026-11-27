import type { EstadoCobranza, EstadoMembresia } from '@corexa/shared';

/**
 * Datos ficticios del seed de desarrollo. Ningún dato corresponde a personas reales:
 * nombres de listas fijas, RUT en un rango alto (40–49 millones), teléfonos
 * +569 0000 xxxx y correos en example.com (dominio reservado para ejemplos).
 * Los identificadores son fijos para que el seed sea reproducible.
 */

export const ID_SUPERADMIN = '01937a00-0000-7000-8000-000000000001';

export interface GimnasioSeed {
  id: string;
  nombre: string;
  telefono: string;
  diasAviso: number;
  diasGracia: number;
  /** Semilla del generador de nombres y RUT: siempre los mismos socios. */
  semilla: number;
  prefijoTelefono: string;
  admin: { id: string; email: string; nombre: string };
  staff: { id: string; email: string; nombre: string; debeCambiarPassword: boolean };
  planes: {
    corto: { id: string; nombre: string; precio: number; duracionDias: number };
    mensual: { id: string; nombre: string; precio: number; duracionDias: number };
    largo: { id: string; nombre: string; precio: number; duracionDias: number };
  };
}

export const GIMNASIOS: readonly GimnasioSeed[] = [
  {
    id: '01937a00-0000-7000-8000-000000000101',
    nombre: 'Gimnasio Cosmos',
    telefono: '+56220000001',
    diasAviso: 3,
    diasGracia: 5,
    semilla: 101,
    prefijoTelefono: '+5690000',
    admin: {
      id: '01937a00-0000-7000-8000-000000000111',
      email: 'admin.cosmos@example.com',
      nombre: 'Administración Cosmos',
    },
    staff: {
      id: '01937a00-0000-7000-8000-000000000112',
      email: 'staff.cosmos@example.com',
      nombre: 'Recepción Cosmos',
      // Para probar el cambio obligatorio de contraseña en el primer inicio de sesión.
      debeCambiarPassword: true,
    },
    planes: {
      corto: {
        id: '01937a00-0000-7000-8000-000000000121',
        nombre: 'Estudiante',
        precio: 18_000,
        duracionDias: 30,
      },
      mensual: {
        id: '01937a00-0000-7000-8000-000000000122',
        nombre: 'Mensual',
        precio: 25_000,
        duracionDias: 30,
      },
      largo: {
        id: '01937a00-0000-7000-8000-000000000123',
        nombre: 'Trimestral',
        precio: 65_000,
        duracionDias: 90,
      },
    },
  },
  {
    id: '01937a00-0000-7000-8000-000000000201',
    nombre: 'Gimnasio Demo Norte',
    telefono: '+56552000002',
    // Configuración distinta para probar que los estados dependen de cada gimnasio.
    diasAviso: 5,
    diasGracia: 3,
    semilla: 201,
    prefijoTelefono: '+5690001',
    admin: {
      id: '01937a00-0000-7000-8000-000000000211',
      email: 'admin.norte@example.com',
      nombre: 'Administración Norte',
    },
    staff: {
      id: '01937a00-0000-7000-8000-000000000212',
      email: 'staff.norte@example.com',
      nombre: 'Recepción Norte',
      debeCambiarPassword: false,
    },
    planes: {
      corto: {
        id: '01937a00-0000-7000-8000-000000000221',
        nombre: 'Pase semanal',
        precio: 8_000,
        duracionDias: 7,
      },
      mensual: {
        id: '01937a00-0000-7000-8000-000000000222',
        nombre: 'Mensual',
        precio: 22_000,
        duracionDias: 30,
      },
      largo: {
        id: '01937a00-0000-7000-8000-000000000223',
        nombre: 'Semestral',
        precio: 120_000,
        duracionDias: 180,
      },
    },
  },
];

export const SUPERADMIN = {
  id: ID_SUPERADMIN,
  email: 'superadmin@example.com',
  nombre: 'Superadmin COREXA',
};

export const NOMBRES = [
  'Camila',
  'Valentina',
  'Javiera',
  'Constanza',
  'Catalina',
  'Fernanda',
  'Antonia',
  'Francisca',
  'Daniela',
  'Isidora',
  'Matías',
  'Benjamín',
  'Vicente',
  'Martín',
  'Joaquín',
  'Tomás',
  'Agustín',
  'Diego',
  'Felipe',
  'Sebastián',
] as const;

export const APELLIDOS = [
  'González',
  'Muñoz',
  'Rojas',
  'Díaz',
  'Pérez',
  'Soto',
  'Contreras',
  'Martínez',
  'Sepúlveda',
  'Morales',
  'Rodríguez',
  'López',
  'Fuentes',
  'Hernández',
  'Torres',
  'Araya',
  'Flores',
  'Espinoza',
  'Valenzuela',
  'Castillo',
  'Tapia',
  'Reyes',
] as const;

/** Un caso de membresía del seed: a cuántos días vence y en qué estado debe quedar. */
export interface CasoSocio {
  diasHastaVencimiento: number;
  plan: keyof GimnasioSeed['planes'];
  estadoMembresia: EstadoMembresia;
  esperado: EstadoCobranza | null;
  /** Para revisar a mano: por qué está este caso. */
  descripcion: string;
  socioActivo?: boolean;
  conHistorial?: boolean;
  sinConsentimientos?: boolean;
}

/**
 * Los 20 casos de cada gimnasio. Incluyen todos los estados de cobranza y sus bordes
 * (CLAUDE.md, sección 9), calculados con los días de aviso (A) y de gracia (G) del gimnasio.
 */
export function casosDeSocios(diasAviso: number, diasGracia: number): CasoSocio[] {
  const A = diasAviso;
  const G = diasGracia;
  return [
    {
      diasHastaVencimiento: 60,
      plan: 'largo',
      estadoMembresia: 'activa',
      esperado: 'al_dia',
      descripcion: 'al día, lejos del vencimiento',
    },
    {
      diasHastaVencimiento: 25,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'al_dia',
      descripcion: 'al día',
    },
    {
      diasHastaVencimiento: 10,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'al_dia',
      descripcion: 'al día',
    },
    {
      diasHastaVencimiento: 30,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'al_dia',
      descripcion: 'pagó hoy',
    },
    {
      diasHastaVencimiento: A + 1,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'al_dia',
      descripcion: 'borde: d = días de aviso + 1',
    },
    {
      diasHastaVencimiento: 20,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'al_dia',
      descripcion: 'al día, con una membresía anterior terminada',
      conHistorial: true,
    },
    {
      diasHastaVencimiento: A,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'por_vencer',
      descripcion: 'borde: d = días de aviso',
    },
    {
      diasHastaVencimiento: 2,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'por_vencer',
      descripcion: 'por vencer',
    },
    {
      diasHastaVencimiento: 1,
      plan: 'corto',
      estadoMembresia: 'activa',
      esperado: 'por_vencer',
      descripcion: 'por vencer, vence mañana',
    },
    {
      diasHastaVencimiento: 0,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'por_vencer',
      descripcion: 'borde: vence hoy',
    },
    {
      diasHastaVencimiento: -1,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'vencido',
      descripcion: 'borde: venció ayer',
    },
    {
      diasHastaVencimiento: -2,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'vencido',
      descripcion: 'vencido',
    },
    {
      diasHastaVencimiento: -G,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'vencido',
      descripcion: 'borde: d = −días de gracia',
    },
    {
      diasHastaVencimiento: -(G + 1),
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'moroso',
      descripcion: 'borde: d = −(días de gracia + 1)',
    },
    {
      diasHastaVencimiento: -15,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'moroso',
      descripcion: 'moroso',
    },
    {
      diasHastaVencimiento: -40,
      plan: 'mensual',
      estadoMembresia: 'activa',
      esperado: 'moroso',
      descripcion: 'moroso, sin consentimientos de contacto',
      sinConsentimientos: true,
    },
    {
      diasHastaVencimiento: -90,
      plan: 'largo',
      estadoMembresia: 'activa',
      esperado: 'moroso',
      descripcion: 'moroso hace tiempo',
    },
    {
      diasHastaVencimiento: 12,
      plan: 'mensual',
      estadoMembresia: 'congelada',
      esperado: 'congelado',
      descripcion: 'congelado con plan vigente',
    },
    {
      diasHastaVencimiento: -8,
      plan: 'mensual',
      estadoMembresia: 'congelada',
      esperado: 'congelado',
      descripcion: 'congelado con plan vencido',
    },
    {
      diasHastaVencimiento: -30,
      plan: 'mensual',
      estadoMembresia: 'terminada',
      esperado: null,
      descripcion: 'socio inactivo, membresía terminada',
      socioActivo: false,
    },
  ];
}
