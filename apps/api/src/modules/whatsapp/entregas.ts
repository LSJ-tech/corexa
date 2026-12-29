import { esRefuerzo, MENSAJES_WHATSAPP, type TipoRefuerzo } from '@corexa/shared';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { clasificarErrorMeta, type TipoErrorMeta } from './errores.js';
import type { AvisoEntrega } from './lectura.js';
import { marcarProblema, problemaDeCuenta, type ProblemaNuevo } from './problema.js';

/**
 * Lo que Meta avisa de cada envío. Aquí solo se anota: nunca cambia `estado` ni `canal`, para no
 * pisar un envío que todavía está `enviando`. La tarea diaria decide qué hacer con las fallas.
 */

const PREFIJO_PRUEBA = 'prueba:';
/** La prueba usa el mensaje de "vence hoy". */
const TIPO_DE_LA_PRUEBA: TipoRefuerzo = 'refuerzo_vence_hoy';
/** Los relojes de Meta y del servidor no son el mismo. */
const HOLGURA_MS = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sin código conocido es un rechazo: una falla avisada por Meta no es dudosa. */
function tipoDeFalla(codigo: number | null): TipoErrorMeta {
  return clasificarErrorMeta(400, codigo);
}

/** Lo que una falla dice de la cuenta o del mensaje, además del envío mismo. */
async function revisarFalla(
  tx: ClienteTx,
  p: { gimnasioId: string; codigo: number | null; tipo: TipoRefuerzo; ahora: Date },
): Promise<ProblemaNuevo | null> {
  const falla = tipoDeFalla(p.codigo);
  if (falla === 'cuenta') {
    return marcarProblema(tx, p.gimnasioId, problemaDeCuenta(p.codigo), p.ahora);
  }
  if (falla === 'mensaje') {
    // No se sabe si salió con botón o sin él: se pausan las dos versiones de ese aviso.
    const nombres = MENSAJES_WHATSAPP.filter((m) => m.tipo === p.tipo).map((m) => m.nombre);
    await tx.mensajeWhatsapp.updateMany({
      where: { gimnasioId: p.gimnasioId, nombre: { in: nombres } },
      data: { estado: 'pausado', actualizadoEn: p.ahora },
    });
  }
  return null;
}

async function anotarPrueba(
  tx: ClienteTx,
  gimnasioId: string,
  cuentaId: string,
  aviso: AvisoEntrega,
  ahora: Date,
): Promise<ProblemaNuevo | null> {
  const cuenta = await tx.cuentaWhatsapp.findFirst({ where: { id: cuentaId, gimnasioId } });
  if (cuenta === null) return null;
  const enviada = cuenta.pruebaEnviadaEn?.getTime() ?? 0;
  // Lo repetido de una prueba anterior no cuenta: ni da por llegada la vigente ni vuelve a
  // marcar un problema ya resuelto.
  if (aviso.momento !== null && aviso.momento * 1000 < enviada - HOLGURA_MS) return null;
  if (aviso.entregado) {
    const anotada = cuenta.pruebaEntregadaEn?.getTime();
    if (anotada !== undefined && anotada >= enviada) return null;
    // Que llegue prueba que la cuenta ya sirve: limpia el problema.
    await tx.cuentaWhatsapp.update({
      where: { id: cuenta.id },
      data: {
        pruebaEntregadaEn: ahora,
        problema: null,
        problemaDesde: null,
        actualizadoEn: ahora,
      },
    });
    return null;
  }
  return revisarFalla(tx, { gimnasioId, codigo: aviso.codigo, tipo: TIPO_DE_LA_PRUEBA, ahora });
}

/** Por la referencia (id del recordatorio) y, si Meta no la trae, por el id del mensaje. */
function filaDelAviso({ referencia, mensajeId }: AvisoEntrega) {
  if (referencia === null) return { proveedorMensajeId: mensajeId };
  return UUID.test(referencia) ? { id: referencia } : null;
}

async function anotarFila(
  tx: ClienteTx,
  gimnasioId: string,
  aviso: AvisoEntrega,
  ahora: Date,
): Promise<ProblemaNuevo | null> {
  const buscada = filaDelAviso(aviso);
  if (buscada === null) return null;
  // Solo lo que salió por WhatsApp.
  const where = { ...buscada, gimnasioId, canal: 'whatsapp' as const, entregadoEn: null };
  if (aviso.entregado) {
    await tx.recordatorio.updateMany({ where, data: { entregadoEn: ahora, falloEntrega: null } });
    return null;
  }
  // Solo la primera vez: un aviso repetido no vuelve a marcar la cuenta.
  const [fila] = await tx.recordatorio.updateManyAndReturn({
    where: { ...where, falloEntrega: null },
    data: { falloEntrega: tipoDeFalla(aviso.codigo) },
    select: { tipo: true },
  });
  // Por WhatsApp solo salen los refuerzos.
  if (fila === undefined || !esRefuerzo(fila.tipo)) return null;
  return revisarFalla(tx, { gimnasioId, codigo: aviso.codigo, tipo: fila.tipo, ahora });
}

/** Devuelve el problema nuevo de la cuenta, para avisar por correo. */
export function anotarEntrega(
  prisma: ClienteBD,
  gimnasioId: string,
  aviso: AvisoEntrega,
  ahora: Date,
): Promise<ProblemaNuevo | null> {
  const { referencia } = aviso;
  return enContexto(prisma, contextoDeSistema(gimnasioId), (tx) => {
    if (!referencia?.startsWith(PREFIJO_PRUEBA)) return anotarFila(tx, gimnasioId, aviso, ahora);
    const cuentaId = referencia.slice(PREFIJO_PRUEBA.length);
    return UUID.test(cuentaId)
      ? anotarPrueba(tx, gimnasioId, cuentaId, aviso, ahora)
      : Promise.resolve(null);
  });
}

/**
 * Los avisos enviados por WhatsApp que Meta no pudo entregar quedan fallidos, sin reintento ni
 * correo. `falloEntrega` se conserva: con él se cuentan los que no llegaron.
 */
export async function cerrarNoEntregados(
  prisma: ClienteBD,
  gimnasioId: string,
  ahora: Date,
): Promise<void> {
  await enContexto(prisma, contextoDeSistema(gimnasioId), (tx) =>
    tx.recordatorio.updateMany({
      where: { gimnasioId, estado: 'enviado', canal: 'whatsapp', falloEntrega: { not: null } },
      data: {
        estado: 'fallido',
        error: 'No se pudo entregar por WhatsApp',
        reintentable: false,
        actualizadoEn: ahora,
      },
    }),
  );
}
