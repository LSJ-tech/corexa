import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import {
  buscarGimnasioParaBajaWhatsapp,
  buscarGimnasioPorNumeroWhatsapp,
  buscarGimnasiosPorCuentaWhatsapp,
} from '../../../src/lib/db/sin-contexto.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearCuentaWhatsapp,
  crearGimnasio,
  crearGimnasioCompleto,
  crearUsuario,
} from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
const app = conectarComoApp();

afterAll(async () => {
  await migrador.cerrar();
  await app.cerrar();
});

const como = <T>(
  gimnasioId: string,
  usuarioId: string,
  tarea: Parameters<typeof enContexto<T>>[2],
) => enContexto(app.prisma, { gimnasioId, usuarioId }, tarea);

/** Gimnasio con la cuenta conectada y un mensaje creado. */
async function escenario() {
  const completo = await crearGimnasioCompleto(migrador.prisma);
  const { gimnasio, admin } = completo;
  const cuenta = await crearCuentaWhatsapp(migrador.prisma, gimnasio.id, {
    conectada: true,
    conectadaPorId: admin.id,
  });
  const mensaje = await migrador.prisma.mensajeWhatsapp.create({
    data: { gimnasioId: gimnasio.id, nombre: 'aviso_de_prueba' },
  });
  return { ...completo, cuenta, mensaje };
}

const leerCuenta = (id: string) =>
  migrador.prisma.cuentaWhatsapp.findUniqueOrThrow({ where: { id } });

/** Lo que hace desconectar: sin clave ni PIN, apagada y sin pruebas. */
const desconectar = (id: string) =>
  migrador.prisma.cuentaWhatsapp.update({
    where: { id },
    data: {
      encendida: false,
      tokenCifrado: null,
      pinCifrado: null,
      pruebaEnviadaEn: null,
      pruebaEntregadaEn: null,
      desconectadaEn: new Date(),
    },
  });

describe('aislamiento de WhatsApp', () => {
  it('el gimnasio A no lista, ve ni modifica la cuenta ni los mensajes de B', async () => {
    const a = await escenario();
    const b = await escenario();

    const visto = await como(a.gimnasio.id, a.admin.id, async (tx) => ({
      cuentas: await tx.cuentaWhatsapp.findMany(),
      mensajes: await tx.mensajeWhatsapp.findMany(),
    }));
    expect(visto.cuentas.map((x) => x.id)).toEqual([a.cuenta.id]);
    expect(visto.mensajes.map((x) => x.id)).toEqual([a.mensaje.id]);
    expect(JSON.stringify(visto)).not.toContain(b.gimnasio.id);

    const editados = await como(a.gimnasio.id, a.admin.id, async (tx) => ({
      cuentas: await tx.cuentaWhatsapp.updateMany({
        where: { id: b.cuenta.id },
        data: { problema: 'cambiado' },
      }),
      mensajes: await tx.mensajeWhatsapp.updateMany({
        where: { id: b.mensaje.id },
        data: { estado: 'aprobado' },
      }),
    }));
    expect(editados.cuentas.count).toBe(0);
    expect(editados.mensajes.count).toBe(0);
    expect((await leerCuenta(b.cuenta.id)).problema).toBeNull();

    await expect(
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.mensajeWhatsapp.create({ data: { gimnasioId: b.gimnasio.id, nombre: 'ajeno' } }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
    const sinCuenta = await crearGimnasio(migrador.prisma);
    await expect(
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.cuentaWhatsapp.create({ data: { gimnasioId: sinCuenta.id } }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('quien conectó la cuenta tiene que ser del mismo gimnasio', async () => {
    const a = await escenario();
    const b = await escenario();
    await expect(
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.cuentaWhatsapp.update({
          where: { id: a.cuenta.id },
          data: { conectadaPorId: b.admin.id },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('sin contexto no se ve, cambia ni crea nada', async () => {
    const a = await escenario();
    await expect(app.prisma.cuentaWhatsapp.findMany()).resolves.toEqual([]);
    await expect(app.prisma.mensajeWhatsapp.findMany()).resolves.toEqual([]);
    await expect(
      app.prisma.cuentaWhatsapp.updateMany({ data: { problema: 'cambiado' } }),
    ).resolves.toEqual({ count: 0 });
    await expect(
      app.prisma.mensajeWhatsapp.updateMany({ data: { estado: 'aprobado' } }),
    ).resolves.toEqual({ count: 0 });
    await expect(
      app.prisma.mensajeWhatsapp.create({ data: { gimnasioId: a.gimnasio.id, nombre: 'otro' } }),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('la aplicación no borra filas ni cambia su identidad', async () => {
    const a = await escenario();
    const en = (tarea: Parameters<typeof como>[2]) => como(a.gimnasio.id, a.admin.id, tarea);
    await expect(
      en((tx) => tx.cuentaWhatsapp.delete({ where: { id: a.cuenta.id } })),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(
      en((tx) => tx.mensajeWhatsapp.delete({ where: { id: a.mensaje.id } })),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(
      en((tx) =>
        tx.mensajeWhatsapp.update({ where: { id: a.mensaje.id }, data: { nombre: 'otro' } }),
      ),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(
      en((tx) =>
        tx.cuentaWhatsapp.update({ where: { id: a.cuenta.id }, data: { creadoEn: new Date() } }),
      ),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(
      en((tx) =>
        tx.mensajeWhatsapp.update({
          where: { id: a.mensaje.id },
          data: { estado: 'aprobado', categoria: 'UTILITY', metaId: '123' },
        }),
      ),
    ).resolves.toMatchObject({ estado: 'aprobado' });
  });

  it('la aplicación anota la entrega y la falla en sus recordatorios', async () => {
    const a = await escenario();
    const aviso = await migrador.prisma.recordatorio.create({
      data: {
        gimnasioId: a.gimnasio.id,
        membresiaId: a.membresia.id,
        tipo: 'preventivo',
        fechaObjetivo: a.membresia.vencimiento,
        cicloVencimiento: a.membresia.vencimiento,
        numero: 1,
        claveIdempotencia: `prueba-${a.membresia.id}`,
      },
    });
    await expect(
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.recordatorio.update({
          where: { id: aviso.id },
          data: { entregadoEn: new Date(), falloEntrega: 'sin_whatsapp' },
        }),
      ),
    ).resolves.toMatchObject({ falloEntrega: 'sin_whatsapp' });
  });
});

describe('reglas de la cuenta', () => {
  it('no se enciende sin prueba entregada, sin clave ni desconectada, tampoco por SQL', async () => {
    const a = await escenario();
    const encender = () =>
      migrador.prisma.$executeRaw`
        UPDATE cuentas_whatsapp SET encendida = true WHERE id = ${a.cuenta.id}::uuid`;
    await expect(encender()).rejects.toThrow(/cuentas_whatsapp_encendida_check/);

    await migrador.prisma.cuentaWhatsapp.update({
      where: { id: a.cuenta.id },
      data: { pruebaEntregadaEn: new Date() },
    });
    await expect(encender()).resolves.toBe(1);

    const sin = (cambio: object) =>
      migrador.prisma.cuentaWhatsapp.update({ where: { id: a.cuenta.id }, data: cambio });
    // Cualquiera de los dos CHECK la detiene.
    await expect(sin({ tokenCifrado: null })).rejects.toThrow(/cuentas_whatsapp_\w+_check/);
    await expect(sin({ desconectadaEn: new Date() })).rejects.toThrow(
      /cuentas_whatsapp_encendida_check/,
    );
    await expect(sin({ pruebaEntregadaEn: null })).rejects.toThrow(
      /cuentas_whatsapp_encendida_check/,
    );
  });

  it('una cuenta conectada tiene cuenta, número y clave', async () => {
    const a = await escenario();
    for (const cambio of [{ wabaId: null }, { phoneNumberId: null }, { tokenCifrado: null }]) {
      await expect(
        migrador.prisma.cuentaWhatsapp.update({ where: { id: a.cuenta.id }, data: cambio }),
      ).rejects.toThrow(/cuentas_whatsapp_conectada_check/);
    }
  });

  it('antes de conectar la fila solo tiene el state', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    await expect(
      como(gimnasio.id, admin.id, (tx) =>
        tx.cuentaWhatsapp.create({
          data: {
            gimnasioId: gimnasio.id,
            stateHash: 'a'.repeat(64),
            stateExpiraEn: new Date(Date.now() + 600_000),
          },
        }),
      ),
    ).resolves.toMatchObject({ encendida: false, wabaId: null, tokenCifrado: null });
  });

  it('un número no sirve a dos gimnasios a la vez, y sí tras desconectar', async () => {
    const a = await escenario();
    const otro = await crearGimnasio(migrador.prisma);
    const conectar = () =>
      crearCuentaWhatsapp(migrador.prisma, otro.id, {
        conectada: true,
        phoneNumberId: a.cuenta.phoneNumberId as string,
      });
    await expect(conectar()).rejects.toMatchObject({ code: 'P2002' });
    await desconectar(a.cuenta.id);
    await expect(conectar()).resolves.toBeTruthy();
  });

  it('la misma cuenta de Meta se admite en dos gimnasios', async () => {
    const a = await escenario();
    const otro = await crearGimnasio(migrador.prisma);
    await expect(
      crearCuentaWhatsapp(migrador.prisma, otro.id, {
        conectada: true,
        wabaId: a.cuenta.wabaId as string,
      }),
    ).resolves.toMatchObject({ wabaId: a.cuenta.wabaId });
  });

  it('un gimnasio tiene una sola cuenta y no repite nombres de mensaje', async () => {
    const a = await escenario();
    await expect(crearCuentaWhatsapp(migrador.prisma, a.gimnasio.id)).rejects.toMatchObject({
      code: 'P2002',
    });
    await expect(
      migrador.prisma.mensajeWhatsapp.create({
        data: { gimnasioId: a.gimnasio.id, nombre: a.mensaje.nombre },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('la base rechaza un estado de mensaje desconocido y admite los cinco', async () => {
    const a = await escenario();
    const marcar = (estado: string) =>
      migrador.prisma.mensajeWhatsapp.update({ where: { id: a.mensaje.id }, data: { estado } });
    for (const estado of ['pendiente', 'aprobado', 'rechazado', 'pausado', 'deshabilitado']) {
      await expect(marcar(estado)).resolves.toMatchObject({ estado });
    }
    await expect(marcar('inventado')).rejects.toThrow();
  });
});

describe('búsqueda sin contexto', () => {
  it('encuentra el gimnasio por su número, salvo desconectada o con el gimnasio inactivo', async () => {
    const a = await escenario();
    const buscar = (phoneNumberId: string) =>
      buscarGimnasioPorNumeroWhatsapp(app.prisma, phoneNumberId);
    const numero = a.cuenta.phoneNumberId as string;
    expect(await buscar(numero)).toBe(a.gimnasio.id);
    expect(await buscar('numero-que-no-existe')).toBeNull();

    await migrador.prisma.gimnasio.update({
      where: { id: a.gimnasio.id },
      data: { activo: false },
    });
    expect(await buscar(numero)).toBeNull();

    const b = await escenario();
    await desconectar(b.cuenta.id);
    expect(await buscar(b.cuenta.phoneNumberId as string)).toBeNull();
  });

  it('para una BAJA alcanza al suspendido, al desconectado y al número anterior', async () => {
    const buscar = (phoneNumberId: string) =>
      app.prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT * FROM gimnasio_para_baja_whatsapp(${phoneNumberId})`;
    const idDe = async (phoneNumberId: string) =>
      buscarGimnasioParaBajaWhatsapp(app.prisma, phoneNumberId);
    const a = await escenario();
    const numero = a.cuenta.phoneNumberId as string;
    await migrador.prisma.gimnasio.update({
      where: { id: a.gimnasio.id },
      data: { activo: false },
    });
    await desconectar(a.cuenta.id);

    // La aplicación la puede ejecutar y no recibe nada más que el id.
    const filas = await buscar(numero);
    expect(filas).toHaveLength(1);
    expect(Object.keys(filas[0] ?? {})).toEqual(['gimnasio_id']);
    expect(await idDe(numero)).toBe(a.gimnasio.id);

    await migrador.prisma.cuentaWhatsapp.update({
      where: { id: a.cuenta.id },
      data: { phoneNumberId: `otro-${numero}`, numerosAnteriores: [numero] },
    });
    expect(await idDe(numero)).toBe(a.gimnasio.id);
    expect(await idDe('numero-que-no-existe')).toBeNull();

    // Otro gimnasio lo conecta: deja de ser del primero.
    const b = await escenario();
    await migrador.prisma.cuentaWhatsapp.update({
      where: { id: b.cuenta.id },
      data: { phoneNumberId: numero },
    });
    expect(await idDe(numero)).toBe(b.gimnasio.id);
  });

  it('devuelve todos los gimnasios conectados de una cuenta de Meta', async () => {
    const wabaId = `waba-compartida-${Date.now()}`;
    const conectar = async () => {
      const gimnasio = await crearGimnasio(migrador.prisma);
      const cuenta = await crearCuentaWhatsapp(migrador.prisma, gimnasio.id, {
        conectada: true,
        wabaId,
      });
      return { gimnasio, cuenta };
    };
    const uno = await conectar();
    const dos = await conectar();
    const desconectada = await conectar();
    const inactivo = await conectar();
    await desconectar(desconectada.cuenta.id);
    await migrador.prisma.gimnasio.update({
      where: { id: inactivo.gimnasio.id },
      data: { activo: false },
    });

    const encontrados = await buscarGimnasiosPorCuentaWhatsapp(app.prisma, wabaId);
    expect(encontrados.sort()).toEqual([uno.gimnasio.id, dos.gimnasio.id].sort());
    expect(await buscarGimnasiosPorCuentaWhatsapp(app.prisma, 'waba-que-no-existe')).toEqual([]);
  });

  it.each([
    ['gimnasio_por_numero_whatsapp', 'cuentas_whatsapp_phone_number_id_key', 'phone_number_id'],
    ['gimnasios_por_cuenta_whatsapp', 'cuentas_whatsapp_waba_id_idx', 'waba_id'],
  ])('%s puede usar su índice', async (funcion, indice, columna) => {
    // Con la tabla casi vacía o sin estadísticas, los dos índices parciales cuestan lo mismo.
    for (let i = 0; i < 20; i += 1) {
      const gimnasio = await crearGimnasio(migrador.prisma);
      await crearCuentaWhatsapp(migrador.prisma, gimnasio.id, { conectada: true });
    }
    await migrador.prisma.$executeRawUnsafe('ANALYZE cuentas_whatsapp');
    const [definida] = await migrador.prisma.$queryRaw<{ consulta: string }[]>`
      SELECT prosrc AS consulta FROM pg_proc WHERE proname = ${funcion}`;
    // El cuerpo de la función, con su parámetro como texto, igual que al llamarla.
    const consulta = (definida?.consulta ?? '').replace(/\bp_\w+_id\b/, '$1::text');
    const plan = await migrador.prisma.$transaction(async (tx) => {
      // Con pocas filas PostgreSQL prefiere recorrer la tabla: se le quita esa opción.
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      return tx.$queryRawUnsafe(`EXPLAIN (FORMAT JSON) ${consulta}`, 'x');
    });
    expect(JSON.stringify(plan)).toContain(indice);
    expect(JSON.stringify(plan)).toContain(`"Index Cond":"((${columna})`);
  });
});

describe('eliminar un gimnasio vacío', () => {
  it('un gimnasio sin socios, con cuenta y mensajes de WhatsApp, se puede eliminar', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    await crearCuentaWhatsapp(migrador.prisma, gimnasio.id, { conectadaPorId: admin.id });
    await migrador.prisma.mensajeWhatsapp.create({
      data: { gimnasioId: gimnasio.id, nombre: 'aviso_de_prueba' },
    });
    const [fila] = await enContexto(
      app.prisma,
      { gimnasioId: gimnasio.id, usuarioId: admin.id, superadmin: true },
      (tx) => tx.$queryRaw<{ resultado: string }[]>`SELECT eliminar_gimnasio_vacio() AS resultado`,
    );
    expect(fila?.resultado).toBe('eliminado');
  });
});
