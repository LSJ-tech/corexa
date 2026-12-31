import {
  ACCIONES_AUDITORIA,
  anteriorALaBaja,
  bajaMasReciente,
  compararDatos,
  dateAFecha,
  diaDe,
  fechaADate,
  inicioDesdeVencimiento,
  permisosNuevos,
  type CampoDatos,
  type DatosAprobarEnvio,
  type EnvioDatos,
  type ListaEnvios,
  type PropuestaDeSocio,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, noEncontrado } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { buscadorDePersonas } from '../importaciones/validar.js';
import { reponerAvisoOmitido } from '../recordatorios/reponer.js';
import { buscadorDeParecidos } from '../socios/parecidos.js';
import { fechaConsentimiento } from '../socios/rutas.js';
import { bajasPorNumero } from './baja-del-numero.js';
import { MENSAJE_REVISADO, tomarEnvio } from './tomar-envio.js';

/**
 * Lo que hace recepción con los envíos: verlos, aprobarlos o descartarlos. RLS limita todo al
 * gimnasio del contexto. Nada se aprueba solo.
 */

const MENSAJE_SIN_SOCIO = 'No encontramos ese socio.';
const MENSAJE_CON_PLAN = 'Este socio ya tiene un plan vigente.';

interface Quien {
  gimnasioId: string;
  usuarioId: string;
}

/** Las fichas que se pueden proponer: por RUT y, entre las que no lo tienen, por persona. */
async function buscadorDeFichas(tx: ClienteTx, ruts: string[]) {
  const conRut = await tx.socio.findMany({
    where: { eliminadoEn: null, rutPendiente: false, rut: { in: ruts } },
    select: { id: true, rut: true },
  });
  const sinRut = await tx.socio.findMany({
    where: { eliminadoEn: null, rutPendiente: true },
    select: { id: true, nombre: true, apellido: true, telefono: true },
  });
  const porRut = new Map(conRut.map((socio) => [socio.rut, socio.id]));
  const mismasPersonas = buscadorDePersonas(sinRut, (socio) => socio);

  return (envio: {
    rut: string;
    nombre: string;
    apellido: string;
    telefono: string;
  }): PropuestaDeSocio | null => {
    const socioId = porRut.get(envio.rut);
    if (socioId !== undefined) return { socioId, por: 'rut' };
    const [ficha, otra] = mismasPersonas(envio);
    if (ficha === undefined || otra !== undefined) return null;
    return { socioId: ficha.id, por: ficha.telefono === envio.telefono ? 'telefono' : 'nombre' };
  };
}

type FilaEnvio = Awaited<ReturnType<typeof tomarEnvio>>;

/** La base entrega la fecha de nacimiento como `Date`; se compara y se muestra como texto. */
function conFechaISO<T extends { fechaNacimiento: Date | null }>(fila: T) {
  const { fechaNacimiento } = fila;
  return {
    ...fila,
    fechaNacimiento: fechaNacimiento === null ? null : dateAFecha(fechaNacimiento),
  };
}

/**
 * Cada envío con la ficha que parece ser la suya y, si su RUT no es de ningún socio, los socios
 * parecidos.
 */
async function paraRevisar(tx: ClienteTx, envios: FilaEnvio[]): Promise<EnvioDatos[]> {
  const proponer = await buscadorDeFichas(
    tx,
    envios.map((envio) => envio.rut),
  );
  const propuestos = envios.map((envio) => ({ envio, propuesta: proponer(envio) }));
  // Los socios se leen solo si algún envío lo necesita.
  const parecidosDe = propuestos.some(({ propuesta }) => propuesta?.por !== 'rut')
    ? await buscadorDeParecidos(tx)
    : null;
  const bajas = await bajasPorNumero(
    tx,
    envios.map((envio) => envio.telefono),
  );
  return propuestos.map(({ envio, propuesta }) => ({
    ...conFechaISO(envio),
    enviadoEn: envio.enviadoEn.toISOString(),
    bajaDelNumero: bajas.get(envio.telefono)?.toISOString() ?? null,
    propuesta,
    parecidos: propuesta?.por === 'rut' ? [] : (parecidosDe?.(envio) ?? []),
  }));
}

/** Un envío por revisar, igual que en la lista. */
export async function envioPorRevisar(tx: ClienteTx, id: string): Promise<EnvioDatos> {
  const fila = await tx.envioDatos.findUnique({ where: { id } });
  if (fila === null) throw noEncontrado(MENSAJE_REVISADO);
  const [envio] = await paraRevisar(tx, [fila]);
  if (envio === undefined) throw noEncontrado(MENSAJE_REVISADO);
  return envio;
}

/** Los envíos por revisar, del más antiguo al más nuevo, y cuántas fichas faltan. */
export async function listaDeEnvios(tx: ClienteTx): Promise<ListaEnvios> {
  const activo = { activo: true, eliminadoEn: null };
  const activos = await tx.socio.count({ where: activo });
  const incompletas = await tx.socio.count({
    where: {
      ...activo,
      OR: [
        { apellido: '' },
        { rutPendiente: true },
        { telefono: null },
        { membresias: { none: { estado: { not: 'terminada' } } } },
      ],
    },
  });
  const envios = await tx.envioDatos.findMany({
    orderBy: [{ enviadoEn: 'asc' }, { id: 'asc' }],
  });
  return { activos, incompletas, envios: await paraRevisar(tx, envios) };
}

/** Cuántos envíos esperan revisión, sin leer ninguno. */
export async function cantidadPorAprobar(tx: ClienteTx): Promise<{ porAprobar: number }> {
  return { porAprobar: await tx.envioDatos.count() };
}

/** La ficha, tomada hasta que termine la transacción. */
async function tomarSocio(tx: ClienteTx, id: string) {
  await tx.$queryRaw`
    SELECT id FROM socios WHERE id = ${id}::uuid AND eliminado_en IS NULL FOR UPDATE`;
  const socio = await tx.socio.findUnique({ where: { id, eliminadoEn: null } });
  if (socio === null) throw noEncontrado(MENSAJE_SIN_SOCIO);
  return socio;
}

type Ficha = Awaited<ReturnType<typeof tomarSocio>>;

async function exigirRutLibre(tx: ClienteTx, rut: string, socioId: string): Promise<void> {
  const otra = await tx.socio.findFirst({
    where: { rut, rutPendiente: false, eliminadoEn: null, id: { not: socioId } },
    select: { nombre: true, apellido: true, activo: true },
  });
  if (otra === null) return;
  const nombre = `${otra.nombre} ${otra.apellido}`.trim();
  const inactivo = otra.activo ? '' : ' (inactivo)';
  throw conflicto(`Ese RUT ya es de ${nombre}${inactivo}. Revisa esa ficha.`);
}

/** Lo vacío de la ficha y, de lo distinto, solo lo elegido. */
function camposAAplicar(envio: FilaEnvio, ficha: Ficha, cambiar: CampoDatos[]): CampoDatos[] {
  return compararDatos(conFechaISO(envio), conFechaISO(ficha))
    .filter(
      ({ campo, estado }) =>
        estado === 'completa' || (estado === 'distinto' && cambiar.includes(campo)),
    )
    .map(({ campo }) => campo);
}

/**
 * La fecha del permiso de WhatsApp que se anota: aceptar de nuevo la renueva con la del envío, sin
 * retroceder si la que tenía para ese número es posterior.
 */
function fechaDeWhatsapp(envio: FilaEnvio, ficha: Ficha, seAnota: boolean) {
  if (!seAnota) return { en: null, renovado: false };
  const antes =
    ficha.aceptaWhatsapp && ficha.telefono === envio.telefono ? ficha.aceptaWhatsappEn : null;
  if (antes !== null && antes >= envio.enviadoEn) return { en: antes, renovado: false };
  return { en: envio.enviadoEn, renovado: antes !== null };
}

/** Los permisos que se anotan, con la fecha en que el socio marcó la casilla. */
function permisosDe(
  envio: FilaEnvio,
  ficha: Ficha,
  final: Pick<Ficha, 'telefono' | 'email' | 'whatsappBajaEn' | 'correoBajaEn'>,
) {
  const dados = permisosNuevos(envio, final);
  const { en: whatsappEn, renovado } = fechaDeWhatsapp(envio, ficha, dados.whatsapp);
  // El de correo conserva su fecha solo si era para este mismo correo.
  const correoEn = fechaConsentimiento(
    dados.correo,
    { acepta: ficha.aceptaCorreo && ficha.email === envio.email, en: ficha.aceptaCorreoEn },
    envio.enviadoEn,
  );
  const nuevos = [
    ...(dados.whatsapp && !ficha.aceptaWhatsapp ? ['whatsapp'] : []),
    ...(dados.correo && !ficha.aceptaCorreo ? ['correo'] : []),
  ];
  return {
    nuevos,
    whatsappRenovado: renovado,
    datos: {
      // Aceptarlo de nuevo deja atrás la baja de ese canal.
      ...(whatsappEn === null
        ? {}
        : { aceptaWhatsapp: true, aceptaWhatsappEn: whatsappEn, whatsappBajaEn: null }),
      ...(correoEn === null
        ? {}
        : { aceptaCorreo: true, aceptaCorreoEn: correoEn, correoBajaEn: null }),
    },
  };
}

/**
 * La BAJA del número del envío que hay que dejar en la ficha: la que impidió anotar el permiso
 * marcado y es posterior a la suya. Así "Editar socio" pide confirmar antes de activarlo.
 */
function bajaQueSeHereda(
  envio: FilaEnvio,
  ficha: Ficha,
  telefonoFinal: string | null,
  baja: Date | null,
): Date | null {
  const impidio =
    envio.aceptaWhatsapp &&
    !ficha.aceptaWhatsapp &&
    telefonoFinal === envio.telefono &&
    anteriorALaBaja(envio.enviadoEn, baja);
  const esPosterior =
    baja !== null && (ficha.whatsappBajaEn === null || baja > ficha.whatsappBajaEn);
  return impidio && esPosterior ? baja : null;
}

/** Pasa a la ficha los campos y permisos que corresponden y dice cuáles fueron. */
async function completarFicha(
  tx: ClienteTx,
  envio: FilaEnvio,
  ficha: Ficha,
  cambiar: CampoDatos[],
): Promise<{ campos: CampoDatos[]; permisos: string[]; whatsappRenovado: boolean }> {
  const campos = camposAAplicar(envio, ficha, cambiar);
  const cambios = {
    ...Object.fromEntries(campos.map((campo) => [campo, envio[campo]])),
    ...(campos.includes('rut') ? { rutPendiente: false } : {}),
  };
  const final = { ...ficha, ...cambios };
  const delNumero = (await bajasPorNumero(tx, [envio.telefono])).get(envio.telefono) ?? null;
  const permisos = permisosDe(envio, ficha, {
    ...final,
    whatsappBajaEn: bajaMasReciente(ficha.whatsappBajaEn, delNumero),
  });
  const heredada = bajaQueSeHereda(envio, ficha, final.telefono, delNumero);
  await tx.socio.update({
    where: { id: ficha.id },
    data: {
      ...cambios,
      ...permisos.datos,
      ...(heredada === null ? {} : { whatsappBajaEn: heredada }),
    },
  });
  return { campos, permisos: permisos.nuevos, whatsappRenovado: permisos.whatsappRenovado };
}

/** El plan de quien no tenía, como lo deja la importación: sin pagos ni avisos. */
async function darPlan(
  tx: ClienteTx,
  { gimnasioId, usuarioId }: Quien,
  socioId: string,
  { planId, vencimiento }: NonNullable<DatosAprobarEnvio['membresia']>,
): Promise<void> {
  const vigente = await tx.membresia.findFirst({
    where: { socioId, estado: { not: 'terminada' } },
    select: { id: true },
  });
  if (vigente !== null) throw conflicto(MENSAJE_CON_PLAN);
  const plan = await tx.plan.findUnique({ where: { id: planId } });
  if (plan === null || !plan.activo) {
    throw errorDeValidacion([{ campo: 'membresia.planId', mensaje: 'Elige un plan activo.' }]);
  }
  const inicio = inicioDesdeVencimiento(vencimiento, plan);
  const nueva = await tx.membresia.create({
    data: {
      gimnasioId,
      socioId,
      planId,
      creadoPorId: usuarioId,
      inicio: fechaADate(inicio),
      vencimiento: fechaADate(vencimiento),
      diaPago: diaDe(vencimiento),
    },
  });
  await registrarAuditoria(tx, {
    gimnasioId,
    usuarioId,
    accion: ACCIONES_AUDITORIA.MEMBRESIA_CREAR,
    entidad: 'membresia',
    entidadId: nueva.id,
    datos: { socioId, planId, inicio, vencimiento },
  });
}

/**
 * Aplica el envío a la ficha elegida y lo borra, todo en la transacción. La comparación se hace
 * de nuevo aquí, con la ficha tomada: lo que se llenó mientras tanto se conserva.
 */
export async function aprobarEnvio(
  tx: ClienteTx,
  quien: Quien,
  envioId: string,
  { veces, socioId, cambiar, membresia }: DatosAprobarEnvio,
  ahora: Date,
): Promise<void> {
  const envio = await tomarEnvio(tx, quien.gimnasioId, envioId, veces);
  const ficha = await tomarSocio(tx, socioId);
  await exigirRutLibre(tx, envio.rut, socioId);
  const { campos, permisos, whatsappRenovado } = await completarFicha(tx, envio, ficha, cambiar);
  if (membresia !== undefined) await darPlan(tx, quien, socioId, membresia);
  // Aceptar el correo permite enviar el aviso que se omitió por no tenerlo.
  const repuestos = permisos.includes('correo') ? await reponerAvisoOmitido(tx, socioId, ahora) : 0;
  await tx.envioDatos.delete({ where: { id: envioId } });
  await registrarAuditoria(tx, {
    ...quien,
    accion: ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR,
    entidad: 'socio',
    entidadId: socioId,
    // Solo ids y nombres de campos: nunca lo que envió.
    datos: {
      envioId,
      campos,
      permisos,
      ...(whatsappRenovado ? { whatsappRenovado } : {}),
      // Sin declarar que tiene 14 años o más, o que es su representante, no se puede enviar.
      declaroEdad: true,
      ...(repuestos > 0 ? { avisosRepuestos: repuestos } : {}),
    },
  });
}

export async function descartarEnvio(
  tx: ClienteTx,
  quien: Quien,
  envioId: string,
  veces: number,
): Promise<void> {
  await tomarEnvio(tx, quien.gimnasioId, envioId, veces);
  await tx.envioDatos.delete({ where: { id: envioId } });
  await registrarAuditoria(tx, {
    ...quien,
    accion: ACCIONES_AUDITORIA.DATOS_SOCIO_DESCARTAR,
    entidad: 'envio_datos',
    entidadId: envioId,
    datos: {},
  });
}
