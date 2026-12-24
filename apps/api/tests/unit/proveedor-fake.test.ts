import type { FechaISO } from '@corexa/shared';
import { describe, expect, it } from 'vitest';
import {
  ErrorProveedorPagos,
  type DatosSuscripcionProveedor,
  type ProveedorPagos,
} from '../../src/modules/cobro-en-linea/proveedor.js';
import { PagosFake } from '../apoyo/pagos-fake.js';

const TOKEN = 'token-de-prueba';

const datos: DatosSuscripcionProveedor = {
  referencia: 'susc-1',
  titulo: 'Mensualidad Plan Mensual',
  monto: 25_000,
  periodoMeses: 1,
  inicio: '2026-12-17' as FechaISO,
  correoPagador: 'socio@ejemplo.cl',
  urlAviso: 'https://api.example.com/avisos/abc',
  urlVuelta: 'https://panel.example.com/suscripcion/abc',
};

async function conSuscripcion() {
  const pagos = new PagosFake();
  const { suscripcionId } = await pagos.crearSuscripcion(TOKEN, datos);
  return { pagos, suscripcionId };
}

describe('ProveedorPagosFake: suscripciones', () => {
  it('crearSuscripcion devuelve un id y un enlace de inscripción simulado, y la guarda pendiente', async () => {
    const pagos = new PagosFake();

    // Como lo usa el negocio: por la interfaz.
    const comoProveedor: ProveedorPagos = pagos;
    const { suscripcionId, urlInscripcion } = await comoProveedor.crearSuscripcion(TOKEN, datos);

    expect(urlInscripcion).toBe(`https://pago.simulado/suscripcion/${suscripcionId}`);
    expect(await pagos.consultarSuscripcion(TOKEN, suscripcionId)).toEqual({
      id: suscripcionId,
      estado: 'pendiente',
      monto: 25_000,
      referencia: 'susc-1',
      vendedorId: '111',
      proximoCargo: '2026-12-17',
      urlInscripcion,
    });
    expect(pagos.suscripciones.get(suscripcionId)?.datos).toEqual(datos);
  });

  it('consultarSuscripcion devuelve null si no existe', async () => {
    expect(await new PagosFake().consultarSuscripcion(TOKEN, 'nada')).toBeNull();
  });

  it('actualizarSuscripcion aplica el cambio y devuelve la lectura', async () => {
    const { pagos, suscripcionId } = await conSuscripcion();

    const activa = await pagos.actualizarSuscripcion(TOKEN, suscripcionId, { estado: 'activa' });
    const nuevoMonto = await pagos.actualizarSuscripcion(TOKEN, suscripcionId, { monto: 30_000 });
    const cancelada = await pagos.actualizarSuscripcion(TOKEN, suscripcionId, {
      estado: 'cancelada',
    });

    expect(activa.estado).toBe('activa');
    expect(nuevoMonto).toMatchObject({ estado: 'activa', monto: 30_000 });
    expect(cancelada.estado).toBe('cancelada');
    expect((await pagos.consultarSuscripcion(TOKEN, suscripcionId))?.estado).toBe('cancelada');
  });

  it('actualizarSuscripcion sobre una suscripción que no existe es un error no transitorio', async () => {
    const error = await new PagosFake()
      .actualizarSuscripcion(TOKEN, 'nada', { estado: 'pausada' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(false);
  });

  it('ignorarSiguienteCambio hace que el PUT no cambie nada y falle como el real, solo esa vez', async () => {
    const { pagos, suscripcionId } = await conSuscripcion();
    pagos.ignorarSiguienteCambio();

    const error = await pagos
      .actualizarSuscripcion(TOKEN, suscripcionId, { monto: 30_000 })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(true);
    expect((error as Error).message).toMatch(/ignoró el cambio/);
    expect((await pagos.consultarSuscripcion(TOKEN, suscripcionId))?.monto).toBe(25_000);

    const reintento = await pagos.actualizarSuscripcion(TOKEN, suscripcionId, { monto: 30_000 });
    expect(reintento.monto).toBe(30_000);
  });
});

describe('ProveedorPagosFake: cargos', () => {
  it('simularCargo deja un pago de la suscripción que consultarCargo y buscarCargos devuelven', async () => {
    const { pagos, suscripcionId } = await conSuscripcion();

    const cargo = pagos.simularCargo(suscripcionId, { estado: 'aprobado' });

    expect(cargo).toEqual({
      id: cargo.id,
      estado: 'aprobado',
      monto: 25_000,
      moneda: 'CLP',
      referencia: 'susc-1',
      vendedorId: '111',
      suscripcionId,
      cargoId: cargo.cargoId,
    });
    expect(await pagos.consultarCargo(TOKEN, cargo.id)).toEqual(cargo);
    expect(await pagos.buscarCargos(TOKEN, suscripcionId)).toContainEqual(cargo);
    // Como el real: consultar el pago a secas no dice de qué suscripción viene.
    expect(await pagos.consultarPago(TOKEN, cargo.id)).toEqual({ ...cargo, suscripcionId: null });
    expect(await pagos.buscarPorReferencia(TOKEN, 'susc-1')).toEqual([
      { ...cargo, suscripcionId: null },
    ]);
    // Cada cargo simulado es un cargo nuevo; con `cargoId` un pago reintenta el mismo cargo.
    expect(cargo.cargoId).toBeTruthy();
    expect(pagos.simularCargo(suscripcionId, { estado: 'aprobado' }).cargoId).not.toBe(
      cargo.cargoId,
    );
    expect(pagos.simularCargo(suscripcionId, { estado: 'aprobado', cargoId: 'c-1' }).cargoId).toBe(
      'c-1',
    );
  });

  it('simularCargo admite otro monto y estado, y recuerda la fecha', async () => {
    const { pagos, suscripcionId } = await conSuscripcion();

    const cargo = pagos.simularCargo(suscripcionId, {
      estado: 'rechazado',
      monto: 20_000,
      fecha: '2027-01-17' as FechaISO,
    });

    expect(cargo).toMatchObject({ estado: 'rechazado', monto: 20_000 });
    expect(pagos.fechasDeCargo.get(cargo.id)).toBe('2027-01-17');
  });

  it('simularCargo usa el monto vigente de la suscripción', async () => {
    const { pagos, suscripcionId } = await conSuscripcion();
    await pagos.actualizarSuscripcion(TOKEN, suscripcionId, { monto: 30_000 });

    expect(pagos.simularCargo(suscripcionId, { estado: 'aprobado' }).monto).toBe(30_000);
  });

  it('buscarCargos solo trae los cargos de esa suscripción, y consultarCargo ignora pagos sueltos', async () => {
    const { pagos, suscripcionId } = await conSuscripcion();
    const otra = await pagos.crearSuscripcion(TOKEN, { ...datos, referencia: 'susc-2' });
    const mio = pagos.simularCargo(suscripcionId, { estado: 'aprobado' });
    pagos.simularCargo(otra.suscripcionId, { estado: 'aprobado' });
    await pagos.crearPreferencia(TOKEN, {
      referencia: 'cobro-1',
      titulo: 'x',
      monto: 1,
      expiraEn: new Date(),
      urlAviso: 'https://x.example.com/a',
      urlVuelta: 'https://x.example.com/v',
    });
    const suelto = pagos.aprobar('cobro-1');

    expect(await pagos.buscarCargos(TOKEN, suscripcionId)).toEqual([mio]);
    expect(await pagos.consultarCargo(TOKEN, suelto.id)).toBeNull();
    expect(await pagos.consultarCargo(TOKEN, 'nada')).toBeNull();
    expect(suelto.suscripcionId).toBeNull();
  });

  it('simularCargo de una suscripción que no existe falla', () => {
    expect(() => new PagosFake().simularCargo('nada', { estado: 'aprobado' })).toThrow();
  });
});

describe('ProveedorPagosFake: fallarSiguiente', () => {
  it.each([true, false])(
    'hace fallar solo la siguiente llamada de suscripciones (transitorio: %s)',
    async (transitorio) => {
      const { pagos, suscripcionId } = await conSuscripcion();
      pagos.fallarSiguiente(transitorio);

      const error = await pagos.consultarSuscripcion(TOKEN, suscripcionId).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ErrorProveedorPagos);
      expect((error as ErrorProveedorPagos).transitorio).toBe(transitorio);
      expect(await pagos.consultarSuscripcion(TOKEN, suscripcionId)).not.toBeNull();
    },
  );

  it.each([
    ['crearSuscripcion', (p: PagosFake) => p.crearSuscripcion(TOKEN, datos)],
    ['actualizarSuscripcion', (p: PagosFake) => p.actualizarSuscripcion(TOKEN, 'x', {})],
    ['consultarCargo', (p: PagosFake) => p.consultarCargo(TOKEN, 'x')],
    ['buscarCargos', (p: PagosFake) => p.buscarCargos(TOKEN, 'x')],
  ])('también afecta a %s', async (_nombre, llamar) => {
    const pagos = new PagosFake();
    pagos.fallarSiguiente(true);

    const error = await llamar(pagos).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
  });
});

describe('ProveedorPagosFake: autorizar', () => {
  it('deja activa la suscripción pendiente, como cuando el socio inscribe su tarjeta', async () => {
    const { pagos, suscripcionId } = await conSuscripcion();

    expect(pagos.autorizar(suscripcionId).estado).toBe('activa');
    expect((await pagos.consultarSuscripcion(TOKEN, suscripcionId))?.estado).toBe('activa');
  });

  it('no revive una cancelada ni inventa suscripciones', async () => {
    const { pagos, suscripcionId } = await conSuscripcion();
    await pagos.actualizarSuscripcion(TOKEN, suscripcionId, { estado: 'cancelada' });

    expect(pagos.autorizar(suscripcionId).estado).toBe('cancelada');
    expect(() => pagos.autorizar('nada')).toThrow();
  });
});
