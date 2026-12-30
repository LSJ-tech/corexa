import { fechaADate, hoyEnChile, sumarDias, type FechaISO } from '@corexa/shared';
import { hashearPassword } from '../../src/lib/password.js';
import type { ConexionBD } from '../../src/lib/db/index.js';
import {
  accessTokenDe,
  conToken,
  crearUsuarioConPassword,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from './app.js';
import { crearSocio, crearUsuario } from './fabricas.js';

/**
 * Gimnasios ficticios con socios, pagos e ingresos, para las pruebas del informe del mes y de
 * Reportes. La app llega como función porque recién existe en el `beforeAll`.
 */
export function escenarioConPagos(prisma: ConexionBD['prisma'], app: () => AppDePrueba['app']) {
  const hoy = hoyEnChile();

  async function gimnasioDePrueba() {
    const { gimnasio, usuario: admin } = await crearUsuarioConPassword(prisma, { rol: 'admin' });
    const plan = await prisma.plan.create({
      data: {
        gimnasioId: gimnasio.id,
        nombre: `Mensual de ${gimnasio.nombre}`,
        precio: 20_000,
        duracionDias: 30,
        duracionMeses: 1,
      },
    });
    return { gimnasio, admin, plan };
  }

  type Gimnasio = Awaited<ReturnType<typeof gimnasioDePrueba>>;

  async function socio(
    g: Gimnasio,
    apellido: string,
    opciones: { diasParaVencer?: number; precioEspecial?: number } = {},
  ) {
    const creado = await crearSocio(prisma, g.gimnasio.id);
    await prisma.socio.update({ where: { id: creado.id }, data: { apellido } });
    const membresia = await prisma.membresia.create({
      data: {
        gimnasioId: g.gimnasio.id,
        socioId: creado.id,
        planId: g.plan.id,
        creadoPorId: g.admin.id,
        inicio: fechaADate('2025-01-01' as FechaISO),
        vencimiento: fechaADate(sumarDias(hoy, opciones.diasParaVencer ?? 20)),
        precioEspecial: opciones.precioEspecial ?? null,
        motivoPrecioEspecial: opciones.precioEspecial === undefined ? null : 'convenio de prueba',
      },
    });
    return { socio: creado, membresia };
  }

  async function pago(
    g: Gimnasio,
    membresiaId: string,
    fecha: FechaISO,
    monto: number,
    anulado = false,
  ) {
    await prisma.pago.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId,
        registradoPorId: g.admin.id,
        monto,
        medio: 'efectivo',
        fechaPago: fechaADate(fecha),
        vencimientoAnterior: fechaADate(hoy),
        vencimientoNuevo: fechaADate(sumarDias(hoy, 30)),
        ...(anulado
          ? {
              anulado: true,
              anuladoEn: new Date(),
              anuladoPorId: g.admin.id,
              motivoAnulacion: 'cobro repetido',
            }
          : {}),
      },
    });
  }

  async function ingreso(g: Gimnasio, socioId: string, fecha: FechaISO) {
    await prisma.asistencia.create({
      data: {
        gimnasioId: g.gimnasio.id,
        socioId,
        registradoEn: new Date(`${fecha}T15:00:00Z`),
        fecha: fechaADate(fecha),
        origen: 'recepcion',
        registradoPorId: g.admin.id,
        estadoCobranza: 'al_dia',
      },
    });
  }

  async function usuarioDelGimnasio(g: Gimnasio, rol: 'staff' | 'entrenador') {
    const usuario = await crearUsuario(prisma, { gimnasioId: g.gimnasio.id, rol });
    await prisma.usuario.update({
      where: { id: usuario.id },
      data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
    });
    return usuario;
  }

  async function tokenDe(email: string) {
    return accessTokenDe(await login(app(), email));
  }

  async function pedir(email: string, url: string) {
    return app().inject({ method: 'GET', url, headers: conToken(await tokenDe(email)) });
  }

  return { gimnasioDePrueba, socio, pago, ingreso, usuarioDelGimnasio, tokenDe, pedir };
}

/** Número y nota de una tarjeta del Excel del informe. */
export function tarjeta(filas: readonly (readonly unknown[])[], titulo: string) {
  const fila = filas.findIndex((f) => f.includes(titulo));
  const columna = filas[fila]?.indexOf(titulo) ?? -1;
  return [filas[fila + 1]?.[columna] ?? null, filas[fila + 2]?.[columna] ?? null];
}
