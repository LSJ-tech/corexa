import { randomUUID } from 'node:crypto';
import { calcularDigitoVerificador, fechaADate, hoyEnChile, sumarDias } from '@corexa/shared';
import type { ConexionBD } from '../../src/lib/db/index.js';

/**
 * Fábricas de datos ficticios para los tests de integración. Se usan con la conexión
 * del migrador (sin RLS) para preparar escenarios; las verificaciones se hacen con la
 * conexión de la aplicación.
 */
type ClientePrisma = ConexionBD['prisma'];

let contador = 0;
function siguiente(): number {
  contador += 1;
  return contador;
}

/** RUT con dígito verificador válido en el rango 40.000.000–49.999.999, poco probable para personas. */
export function rutFicticio(): string {
  const cuerpo = String(40_000_000 + Math.floor(Math.random() * 10_000_000));
  return `${cuerpo}-${calcularDigitoVerificador(cuerpo)}`;
}

/**
 * Apellido y celular propios para cada persona que se inscribe por la API: así ninguna se parece a
 * otra y el alta no pide confirmarla.
 */
export function personaFicticia(apellido: string) {
  const numero = siguiente();
  return {
    apellido: `${apellido} ${numero}`,
    telefono: `+5692${String(numero).padStart(7, '0')}`,
  };
}

export function crearGimnasio(prisma: ClientePrisma, nombre = `Gimnasio de prueba ${siguiente()}`) {
  return prisma.gimnasio.create({ data: { nombre, telefono: '+56221234567' } });
}

export function crearUsuario(
  prisma: ClientePrisma,
  datos: { gimnasioId: string | null; rol: 'superadmin' | 'admin' | 'staff' | 'entrenador' },
) {
  return prisma.usuario.create({
    data: {
      gimnasioId: datos.gimnasioId,
      rol: datos.rol,
      email: `prueba-${randomUUID()}@example.com`,
      nombre: 'Usuario de prueba',
      passwordHash: 'sin-uso-en-esta-etapa',
      debeCambiarPassword: false,
    },
  });
}

export function crearPlan(prisma: ClientePrisma, gimnasioId: string) {
  return prisma.plan.create({
    data: { gimnasioId, nombre: `Plan ${siguiente()}`, precio: 25_000, duracionDias: 30 },
  });
}

export function crearSocio(prisma: ClientePrisma, gimnasioId: string) {
  return prisma.socio.create({
    data: {
      gimnasioId,
      rut: rutFicticio(),
      nombre: 'Socia',
      apellido: `De Prueba ${siguiente()}`,
      telefono: '+56912345678',
    },
  });
}

export function crearMembresia(
  prisma: ClientePrisma,
  datos: {
    gimnasioId: string;
    socioId: string;
    planId: string;
    creadoPorId: string;
    estado?: 'activa' | 'congelada' | 'terminada';
  },
) {
  const inicio = hoyEnChile();
  return prisma.membresia.create({
    data: {
      gimnasioId: datos.gimnasioId,
      socioId: datos.socioId,
      planId: datos.planId,
      creadoPorId: datos.creadoPorId,
      inicio: fechaADate(inicio),
      vencimiento: fechaADate(sumarDias(inicio, 30)),
      estado: datos.estado ?? 'activa',
    },
  });
}

/**
 * La cuenta de cobro de un gimnasio. Sin opciones queda recién pedida, sin tokens. Con
 * `conectada` o `encendido` trae vendedor y textos que hacen de tokens ya cifrados (no son
 * tokens reales: esta capa nunca cifra); queda encendida salvo que se pida lo contrario.
 */
export function crearCuentaCobro(
  prisma: ClientePrisma,
  gimnasioId: string,
  opciones: {
    conectada?: boolean;
    encendido?: boolean;
    vendedorId?: string;
    conectadaPorId?: string;
  } = {},
) {
  const conectada = opciones.conectada === true || opciones.encendido === true;
  return prisma.cuentaCobro.create({
    data: {
      gimnasioId,
      encendido: opciones.encendido ?? conectada,
      conectadaPorId: opciones.conectadaPorId ?? null,
      ...(conectada
        ? {
            vendedorId: opciones.vendedorId ?? String(1_000_000 + siguiente()),
            accessTokenCifrado: `cifrado-de-prueba-${randomUUID()}`,
            refreshTokenCifrado: `cifrado-de-prueba-${randomUUID()}`,
            tokenExpiraEn: new Date(Date.now() + 6 * 3_600_000),
            conectadaEn: new Date(),
          }
        : {}),
    },
  });
}

/**
 * La cuenta de WhatsApp de un gimnasio. Sin opciones queda recién pedida, sin datos de Meta.
 * Con `conectada` o `encendida` trae identificadores inventados y un texto que hace de clave ya
 * cifrada; `encendida` además deja la prueba entregada.
 */
export function crearCuentaWhatsapp(
  prisma: ClientePrisma,
  gimnasioId: string,
  opciones: {
    conectada?: boolean;
    encendida?: boolean;
    wabaId?: string;
    phoneNumberId?: string;
    conectadaPorId?: string;
  } = {},
) {
  const encendida = opciones.encendida === true;
  const conectada = opciones.conectada === true || encendida;
  const numero = `${Date.now()}${siguiente()}`;
  return prisma.cuentaWhatsapp.create({
    data: {
      gimnasioId,
      encendida,
      conectadaPorId: opciones.conectadaPorId ?? null,
      pruebaEntregadaEn: encendida ? new Date() : null,
      ...(conectada
        ? {
            wabaId: opciones.wabaId ?? `waba-${numero}`,
            phoneNumberId: opciones.phoneNumberId ?? `numero-${numero}`,
            numeroVisible: '+56 9 0000 0000',
            tokenCifrado: `cifrado-de-prueba-${randomUUID()}`,
            conectadaEn: new Date(),
          }
        : {}),
    },
  });
}

/** El enlace de pago activo de un socio. */
export function crearEnlacePago(prisma: ClientePrisma, gimnasioId: string, socioId: string) {
  return prisma.enlacePago.create({ data: { gimnasioId, socioId } });
}

/**
 * La suscripción de cobro automático de una membresía, recién creada (`pendiente`). El correo es
 * ficticio. `datos` pisa cualquier campo.
 */
export function crearSuscripcionCobro(
  prisma: ClientePrisma,
  datos: {
    gimnasioId: string;
    membresiaId: string;
    enlaceId: string;
    estado?: 'pendiente' | 'activa' | 'pausada' | 'cancelada';
    monto?: number;
    correoPagador?: string;
  },
) {
  return prisma.suscripcionCobro.create({
    data: {
      gimnasioId: datos.gimnasioId,
      membresiaId: datos.membresiaId,
      enlaceId: datos.enlaceId,
      correoPagador: datos.correoPagador ?? `pagador${siguiente()}@example.com`,
      monto: datos.monto ?? 25_000,
      periodoMeses: 1,
      estado: datos.estado ?? 'pendiente',
    },
  });
}

/**
 * La cuenta de Mercado Pago de la plataforma (una sola fila). Trae textos que hacen de tokens ya
 * cifrados (no son tokens reales). Si ya existe, la deja como se pide.
 */
export function crearCuentaCorexa(prisma: ClientePrisma, opciones: { encendido?: boolean } = {}) {
  const datos = {
    vendedorId: String(1_000_000 + siguiente()),
    accessTokenCifrado: `cifrado-de-prueba-${randomUUID()}`,
    refreshTokenCifrado: `cifrado-de-prueba-${randomUUID()}`,
    tokenExpiraEn: new Date(Date.now() + 6 * 3_600_000),
    conectadaEn: new Date(),
    encendido: opciones.encendido ?? true,
  };
  return prisma.cuentaCorexa.upsert({ where: { id: 1 }, create: datos, update: datos });
}

/** Un cobro de la mensualidad de COREXA, recién abierto (`creado`). `datos` pisa los valores. */
export function crearCobroCorexa(
  prisma: ClientePrisma,
  datos: {
    gimnasioId: string;
    creadoPorId: string;
    monto?: number;
    estado?: 'creado' | 'aplicado' | 'rechazado' | 'vencido' | 'por_revisar' | 'resuelto';
    pagoId?: string;
    urlPago?: string;
    expiraEn?: Date;
  },
) {
  const hoy = hoyEnChile();
  return prisma.cobroCorexa.create({
    data: {
      gimnasioId: datos.gimnasioId,
      creadoPorId: datos.creadoPorId,
      monto: datos.monto ?? 39_990,
      fecha: fechaADate(hoy),
      cubreHasta: fechaADate(sumarDias(hoy, 30)),
      estado: datos.estado ?? 'creado',
      pagoId: datos.pagoId ?? null,
      urlPago: datos.urlPago ?? null,
      expiraEn: datos.expiraEn ?? new Date(Date.now() + 3_600_000),
    },
  });
}

/** Un gimnasio con su admin, un plan, un socio y una membresía activa. */
export async function crearGimnasioCompleto(prisma: ClientePrisma) {
  const gimnasio = await crearGimnasio(prisma);
  const admin = await crearUsuario(prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
  const plan = await crearPlan(prisma, gimnasio.id);
  const socio = await crearSocio(prisma, gimnasio.id);
  const membresia = await crearMembresia(prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.id,
  });
  return { gimnasio, admin, plan, socio, membresia };
}

export type GimnasioCompleto = Awaited<ReturnType<typeof crearGimnasioCompleto>>;
