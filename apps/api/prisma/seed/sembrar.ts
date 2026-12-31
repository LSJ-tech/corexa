import {
  calcularDigitoVerificador,
  calcularEstadoCobranza,
  fechaADate,
  parsearFechaISO,
  sumarDias,
  type EstadoCobranza,
  type FechaISO,
} from '@corexa/shared';
import type { ClienteTx, ConexionBD } from '../../src/lib/db/index.js';
import { hashearPassword } from '../../src/lib/password.js';
import {
  APELLIDOS,
  casosDeSocios,
  GIMNASIOS,
  NOMBRES,
  SUPERADMIN,
  type CasoSocio,
  type GimnasioSeed,
} from './datos.js';
import { enSerie } from '../../src/lib/serie.js';

type ClientePrisma = ConexionBD['prisma'];

export interface OpcionesSeed {
  /** Contraseña de todos los usuarios del seed (solo para desarrollo). */
  password: string;
  /** Día de referencia: los vencimientos se calculan desde aquí. */
  hoy: FechaISO;
}

export type ConteoEstados = Record<EstadoCobranza | 'sin_membresia_vigente', number>;

export interface ResumenGimnasio {
  id: string;
  nombre: string;
  socios: number;
  porEstado: ConteoEstados;
}

/** Generador pseudoaleatorio con semilla (mulberry32): mismos datos en cada ejecución. */
function generador(semilla: number): () => number {
  let estado = semilla >>> 0;
  return () => {
    estado = (estado + 0x6d2b79f5) >>> 0;
    let t = estado;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function elegir<T>(lista: readonly T[], azar: () => number): T {
  const elemento = lista[Math.floor(azar() * lista.length)];
  if (elemento === undefined) throw new Error('Lista vacía en el seed.');
  return elemento;
}

function sinTildes(texto: string): string {
  return texto.normalize('NFD').replaceAll(/[̀-ͯ]/g, '');
}

function fecha(valor: string): FechaISO {
  const resultado = parsearFechaISO(valor);
  if (resultado === null) throw new Error(`Fecha inválida en el seed: ${valor}`);
  return resultado;
}

/** Borra lo que dejó un seed anterior. Solo toca los gimnasios del seed y sus usuarios. */
async function borrarSeedAnterior(tx: ClienteTx): Promise<void> {
  const gimnasioIds = GIMNASIOS.map((g) => g.id);
  const usuarios = await tx.usuario.findMany({
    where: { gimnasioId: { in: gimnasioIds } },
    select: { id: true },
  });
  const usuarioIds = usuarios.map((u) => u.id);

  await tx.auditoria.deleteMany({
    where: {
      OR: [
        { gimnasioId: { in: gimnasioIds } },
        { gimnasioId: null, usuarioId: { in: usuarioIds } },
      ],
    },
  });
  await tx.sesion.updateMany({
    where: { usuarioId: { in: usuarioIds } },
    data: { reemplazadaPorId: null },
  });
  await tx.sesion.deleteMany({ where: { usuarioId: { in: usuarioIds } } });
  await tx.tokenRecuperacion.deleteMany({ where: { usuarioId: { in: usuarioIds } } });
  // Asistencias, recordatorios, pagos e importaciones apuntan a membresías y usuarios: van antes.
  // Los cobros en línea apuntan a membresías, enlaces, planes, pagos y suscripciones de cobro;
  // estas, a membresías y enlaces; los enlaces, a socios.
  await tx.cobroEnLinea.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.suscripcionCobro.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.enlacePago.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.cuentaCobro.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.asistencia.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.dispositivoAsistencia.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.activacionTablet.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.cartelAsistencia.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.logoGimnasio.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.recordatorio.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.pago.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.avisoPagoSuscripcion.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  // Las solicitudes de plan apuntan a los pagos de la suscripción (RESTRICT): van antes.
  await tx.solicitudPlan.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.cobroCorexa.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.pagoSuscripcion.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.suscripcion.updateMany({
    where: { referidoPorId: { in: gimnasioIds } },
    data: { referidoPorId: null },
  });
  await tx.suscripcion.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.importacion.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  // Las solicitudes apuntan a usuarios y gimnasios (ON DELETE RESTRICT): van antes que ellos.
  await tx.solicitudAprobacion.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  // Los aparatos de avisos también apuntan a usuarios y gimnasios (RESTRICT).
  await tx.suscripcionPush.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  // Los avisos de COREXA, igual.
  await tx.avisoCorexa.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  // Los contactos de rescate apuntan a socios y usuarios (RESTRICT).
  await tx.contactoRescate.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  // Los ajustes de vencimiento apuntan a membresías y usuarios (RESTRICT).
  await tx.ajusteVencimiento.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  // Los códigos de "Actualiza tus datos" apuntan a usuarios, y los envíos al gimnasio.
  // Las constancias de autorización apuntan a socios y usuarios (RESTRICT).
  await tx.autorizacion.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.codigoDatos.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.envioDatos.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  // La cuenta de WhatsApp apunta a quien la conectó (RESTRICT): va antes que los usuarios.
  await tx.mensajeWhatsapp.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.cuentaWhatsapp.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.membresia.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.socio.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.plan.deleteMany({ where: { gimnasioId: { in: gimnasioIds } } });
  await tx.usuario.deleteMany({ where: { id: { in: usuarioIds } } });
  await tx.gimnasio.deleteMany({ where: { id: { in: gimnasioIds } } });
}

/** El superadmin se actualiza en vez de borrarse: puede tener historial en otros gimnasios. */
async function prepararSuperadmin(tx: ClienteTx, passwordHash: string): Promise<void> {
  const datos = {
    email: SUPERADMIN.email,
    nombre: SUPERADMIN.nombre,
    passwordHash,
    rol: 'superadmin' as const,
    gimnasioId: null,
    activo: true,
    debeCambiarPassword: false,
    intentosFallidos: 0,
    bloqueadoHasta: null,
  };
  await tx.usuario.upsert({
    where: { id: SUPERADMIN.id },
    create: { id: SUPERADMIN.id, ...datos },
    update: datos,
  });
  // La contraseña cambió: las sesiones anteriores dejan de servir.
  await tx.sesion.updateMany({
    where: { usuarioId: SUPERADMIN.id, revocadaEn: null },
    data: { revocadaEn: new Date(), motivoRevocacion: 'cambio_password' },
  });
}

async function crearSocioConMembresia(
  tx: ClienteTx,
  gimnasio: GimnasioSeed,
  caso: CasoSocio,
  indice: number,
  datosSocio: { nombre: string; apellido: string; rut: string },
  hoy: FechaISO,
): Promise<EstadoCobranza | null> {
  const plan = gimnasio.planes[caso.plan];
  const conEmail = indice % 2 === 0 && caso.sinConsentimientos !== true;
  const email = conEmail
    ? sinTildes(
        `${datosSocio.nombre}.${datosSocio.apellido}.${indice + 1}@example.com`,
      ).toLowerCase()
    : null;
  const aceptaWhatsapp = caso.sinConsentimientos !== true;
  const ahora = new Date();

  const socio = await tx.socio.create({
    data: {
      gimnasioId: gimnasio.id,
      ...datosSocio,
      telefono: `${gimnasio.prefijoTelefono}${String(indice + 1).padStart(4, '0')}`,
      email,
      fechaNacimiento:
        indice % 3 === 0
          ? fechaADate(fecha(`${1980 + indice}-${String((indice % 12) + 1).padStart(2, '0')}-15`))
          : null,
      aceptaWhatsapp,
      aceptaWhatsappEn: aceptaWhatsapp ? ahora : null,
      aceptaCorreo: email !== null,
      aceptaCorreoEn: email !== null ? ahora : null,
      activo: caso.socioActivo ?? true,
    },
  });

  const vencimiento = sumarDias(hoy, caso.diasHastaVencimiento);
  const inicio = sumarDias(vencimiento, -plan.duracionDias);

  if (caso.conHistorial === true) {
    await tx.membresia.create({
      data: {
        gimnasioId: gimnasio.id,
        socioId: socio.id,
        planId: plan.id,
        creadoPorId: gimnasio.admin.id,
        inicio: fechaADate(sumarDias(inicio, -plan.duracionDias)),
        vencimiento: fechaADate(inicio),
        estado: 'terminada',
      },
    });
  }

  await tx.membresia.create({
    data: {
      gimnasioId: gimnasio.id,
      socioId: socio.id,
      planId: plan.id,
      creadoPorId: gimnasio.admin.id,
      inicio: fechaADate(inicio),
      vencimiento: fechaADate(vencimiento),
      estado: caso.estadoMembresia,
    },
  });

  return calcularEstadoCobranza({
    vencimiento,
    hoy,
    estadoMembresia: caso.estadoMembresia,
    diasAviso: gimnasio.diasAviso,
    diasGracia: gimnasio.diasGracia,
  });
}

async function sembrarGimnasio(
  tx: ClienteTx,
  gimnasio: GimnasioSeed,
  hashes: { admin: string; staff: string },
  hoy: FechaISO,
): Promise<ResumenGimnasio> {
  await tx.gimnasio.create({
    data: {
      id: gimnasio.id,
      nombre: gimnasio.nombre,
      telefono: gimnasio.telefono,
      diasAviso: gimnasio.diasAviso,
      diasGracia: gimnasio.diasGracia,
    },
  });
  await tx.usuario.create({
    data: {
      ...gimnasio.admin,
      gimnasioId: gimnasio.id,
      rol: 'admin',
      passwordHash: hashes.admin,
      debeCambiarPassword: false,
    },
  });
  await tx.usuario.create({
    data: {
      id: gimnasio.staff.id,
      email: gimnasio.staff.email,
      nombre: gimnasio.staff.nombre,
      gimnasioId: gimnasio.id,
      rol: 'staff',
      passwordHash: hashes.staff,
      debeCambiarPassword: gimnasio.staff.debeCambiarPassword,
    },
  });
  await tx.plan.createMany({
    data: Object.values(gimnasio.planes).map((plan) => ({ ...plan, gimnasioId: gimnasio.id })),
  });

  const azar = generador(gimnasio.semilla);
  const rutsUsados = new Set<string>();
  const porEstado: ConteoEstados = {
    al_dia: 0,
    por_vencer: 0,
    vencido: 0,
    moroso: 0,
    congelado: 0,
    sin_membresia_vigente: 0,
  };

  const casos = casosDeSocios(gimnasio.diasAviso, gimnasio.diasGracia);
  await enSerie(casos, async (caso, indice) => {
    let rut: string;
    do {
      const cuerpo = String(40_000_000 + Math.floor(azar() * 10_000_000));
      rut = `${cuerpo}-${calcularDigitoVerificador(cuerpo)}`;
    } while (rutsUsados.has(rut));
    rutsUsados.add(rut);

    const datosSocio = { nombre: elegir(NOMBRES, azar), apellido: elegir(APELLIDOS, azar), rut };
    const estado = await crearSocioConMembresia(tx, gimnasio, caso, indice, datosSocio, hoy);

    // Autoverificación: cada caso debe quedar exactamente en el estado para el que existe.
    if (estado !== caso.esperado) {
      throw new Error(
        `Seed inconsistente en ${gimnasio.nombre}: "${caso.descripcion}" quedó ${String(estado)} y se esperaba ${String(caso.esperado)}.`,
      );
    }
    porEstado[estado ?? 'sin_membresia_vigente'] += 1;
    return true;
  });

  return { id: gimnasio.id, nombre: gimnasio.nombre, socios: casos.length, porEstado };
}

/**
 * Siembra los datos ficticios de desarrollo. Se puede ejecutar varias veces: borra lo
 * que dejó una ejecución anterior y vuelve a crear exactamente lo mismo. Usa la conexión
 * del rol de migraciones (dueño de las tablas).
 */
export async function sembrar(
  prisma: ClientePrisma,
  opciones: OpcionesSeed,
): Promise<ResumenGimnasio[]> {
  // Hashear fuera de la transacción: es lento a propósito.
  const hashSuperadmin = await hashearPassword(opciones.password);
  const hashesPorGimnasio = await Promise.all(
    GIMNASIOS.map(async () => ({
      admin: await hashearPassword(opciones.password),
      staff: await hashearPassword(opciones.password),
    })),
  );

  return prisma.$transaction(
    async (tx) => {
      await borrarSeedAnterior(tx);
      await prepararSuperadmin(tx, hashSuperadmin);
      const resumen: ResumenGimnasio[] = [];
      await enSerie(GIMNASIOS, async (gimnasio, i) => {
        const hashes = hashesPorGimnasio[i];
        if (!hashes) throw new Error('Faltan los hashes del gimnasio.');
        resumen.push(await sembrarGimnasio(tx, gimnasio, hashes, opciones.hoy));
        return true;
      });
      return resumen;
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
}
