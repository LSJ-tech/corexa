import { randomUUID } from 'node:crypto';
import { diaDe, fechaADate, hoyEnChile, sumarMesesConDia, type FechaISO } from '@corexa/shared';
import { expect } from 'vitest';
import { cifrar } from '../../src/lib/cifrado.js';
import { hashearPassword } from '../../src/lib/password.js';
import {
  accessTokenDe,
  conToken,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from './app.js';
import { CLAVE_CIFRADO_PRUEBA } from './config.js';
import { crearCuentaCorexa, crearGimnasio, crearUsuario } from './fabricas.js';

/** Lo común de los tests de pagar COREXA en línea: un gimnasio listo para pagar y sus pedidos. */

type ClientePrisma = Parameters<typeof crearGimnasio>[0];

export const PRECIO_COREXA = 39_990;
export const DIA_DE_COBRO = 5;

/** Deja conectada y encendida la cuenta de la plataforma, con tokens cifrados de verdad. */
export async function conectarCuentaCorexa(prisma: ClientePrisma, vendedorId: string) {
  await crearCuentaCorexa(prisma);
  return prisma.cuentaCorexa.update({
    where: { id: 1 },
    data: {
      vendedorId,
      encendido: true,
      renovacionFallidaEn: null,
      accessTokenCifrado: cifrar('token-de-prueba', CLAVE_CIFRADO_PRUEBA),
      refreshTokenCifrado: cifrar('refresco-de-prueba', CLAVE_CIFRADO_PRUEBA),
      tokenExpiraEn: new Date(Date.now() + 30 * 24 * 3_600_000),
    },
  });
}

export async function iniciarSesion(
  prueba: AppDePrueba,
  prisma: ClientePrisma,
  gimnasioId: string | null,
  rol: 'superadmin' | 'admin' | 'staff' | 'entrenador',
) {
  const usuario = await crearUsuario(prisma, { gimnasioId, rol });
  await prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const token = accessTokenDe(
    await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva()),
  );
  return { id: usuario.id, token };
}

export interface DatosSuscripcion {
  precioMensual?: number;
  /** Por defecto, un día de cobro del mes que viene: pagar hoy cubre un mes completo. */
  vigenteHasta?: FechaISO | null;
  pruebaHasta?: FechaISO | null;
}

/** Un gimnasio con su administrador (con sesión) y su suscripción. No toca la cuenta de COREXA. */
export async function crearGimnasioConSuscripcion(
  prueba: AppDePrueba,
  prisma: ClientePrisma,
  datos: DatosSuscripcion = {},
) {
  const gimnasio = await crearGimnasio(prisma);
  const plan = await prisma.planComercial.create({
    data: { nombre: `Plan ${randomUUID().slice(0, 8)}`, precioMensual: PRECIO_COREXA },
  });
  const vigenteHasta =
    datos.vigenteHasta === undefined
      ? sumarMesesConDia(hoyEnChile(), 1, DIA_DE_COBRO)
      : datos.vigenteHasta;
  const pruebaHasta = datos.pruebaHasta ?? null;
  await prisma.suscripcion.create({
    data: {
      gimnasioId: gimnasio.id,
      planId: plan.id,
      precioMensual: datos.precioMensual ?? PRECIO_COREXA,
      diaCobro: DIA_DE_COBRO,
      vigenteHasta: vigenteHasta === null ? null : fechaADate(vigenteHasta),
      pruebaHasta: pruebaHasta === null ? null : fechaADate(pruebaHasta),
    },
  });
  const admin = await iniciarSesion(prueba, prisma, gimnasio.id, 'admin');
  return { gimnasio, plan, admin };
}

/** El mismo día del mes siguiente. */
export const unMesMas = (fecha: FechaISO) => sumarMesesConDia(fecha, 1, diaDe(fecha));

export const pagarEnLinea = (prueba: AppDePrueba, token: string) =>
  prueba.app.inject({
    method: 'POST',
    url: '/v1/suscripcion/pago-en-linea',
    remoteAddress: ipNueva(),
    headers: conToken(token),
  });

export const revisarPago = (
  prueba: AppDePrueba,
  token: string,
  cobroId: string,
  cuerpo: object = {},
) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/suscripcion/pago-en-linea/${cobroId}/revisar`,
    remoteAddress: ipNueva(),
    headers: conToken(token),
    payload: cuerpo,
  });

/** Abre el cobro por la ruta y lo devuelve como quedó en la base. */
export async function abrirCobro(
  prueba: AppDePrueba,
  prisma: ClientePrisma,
  e: { gimnasio: { id: string }; admin: { token: string } },
) {
  const respuesta = await pagarEnLinea(prueba, e.admin.token);
  expect(respuesta.statusCode, respuesta.body).toBe(200);
  return prisma.cobroCorexa.findFirstOrThrow({
    where: { gimnasioId: e.gimnasio.id },
    orderBy: { id: 'desc' },
  });
}
