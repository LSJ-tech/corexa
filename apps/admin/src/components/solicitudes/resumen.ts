import {
  diferenciaEnDias,
  formatearFecha,
  formatearPesos,
  textoDuracion,
  type DetalleSolicitud,
  type EstadoSolicitud,
  type FechaISO,
  type Solicitud,
  type VistaPlan,
} from '@corexa/shared';

/** Cómo se llama cada estado de una solicitud, para quien la mira. */
export const TEXTO_ESTADO_SOLICITUD: Record<EstadoSolicitud, string> = {
  pendiente: 'Esperando aprobación',
  aprobada: 'Aprobada',
  rechazada: 'Rechazada',
  vencida: 'Venció sin respuesta',
  no_aplicable: 'Ya no se pudo aplicar',
};

const nombreDelSocio = (s: Solicitud) =>
  s.socio === null ? 'un socio que ya no existe' : `${s.socio.nombre} ${s.socio.apellido}`;

const fecha = (f: string) => formatearFecha(f as FechaISO);
const dias = (n: number) => (n === 1 ? '1 día' : `${String(n)} días`);
const visitas = (v: number | null) => (v === null ? 'sin límite' : String(v));

/** Cómo queda un plan: "$25.000 · 1 mes, máximo 3 por semana". */
function descripcionDePlan(p: VistaPlan): string {
  const limite = p.visitasSemana === null ? '' : `, máximo ${String(p.visitasSemana)} por semana`;
  return `${formatearPesos(p.precio)} · ${textoDuracion(p)}${limite}`;
}

/** Qué cambia entre el plan de hoy y lo pedido, una línea por cambio. */
export function lineasDeCambioDePlan(actual: VistaPlan, propuesto: VistaPlan): string[] {
  const lineas: string[] = [];
  if (actual.precio !== propuesto.precio) {
    lineas.push(`Precio: ${formatearPesos(actual.precio)} → ${formatearPesos(propuesto.precio)}`);
  }
  const duracionAntes = textoDuracion(actual);
  const duracionDespues = textoDuracion(propuesto);
  if (duracionAntes !== duracionDespues) {
    lineas.push(`Duración: ${duracionAntes} → ${duracionDespues}`);
  }
  if (actual.nombre !== propuesto.nombre) {
    lineas.push(`Nombre: ${actual.nombre} → ${propuesto.nombre}`);
  }
  if (actual.visitasSemana !== propuesto.visitasSemana) {
    lineas.push(
      `Visitas por semana: ${visitas(actual.visitasSemana)} → ${visitas(propuesto.visitasSemana)}`,
    );
  }
  // Solo lo hace un administrador: lo que se pide nunca cambia si el plan está activo.
  if (actual.activo !== propuesto.activo) {
    lineas.push(propuesto.activo ? 'Pasa a activo' : 'Pasa a inactivo');
  }
  return lineas;
}

type Resumen = { titulo: string; detalle: string | null };
type DetalleDe<C extends DetalleSolicitud['clase']> = Extract<DetalleSolicitud, { clase: C }>;

function resumenDePlan(s: Solicitud, d: DetalleDe<'plan'> | null): Resumen {
  if (s.tipo === 'crear_plan') {
    if (d === null) return { titulo: 'Crear un plan', detalle: null };
    return {
      titulo: `Crear el plan «${d.propuesto.nombre}»`,
      detalle: descripcionDePlan(d.propuesto),
    };
  }
  if (d === null) return { titulo: 'Cambiar un plan', detalle: null };
  const titulo = `Cambiar el plan «${(d.actual ?? d.propuesto).nombre}»`;
  if (d.actual === null) return { titulo, detalle: `Queda así: ${descripcionDePlan(d.propuesto)}` };
  const lineas = lineasDeCambioDePlan(d.actual, d.propuesto);
  return {
    titulo,
    detalle: lineas.length === 0 ? 'Sin cambios respecto del plan de hoy.' : lineas.join(' · '),
  };
}

function tituloDePrecio(d: DetalleDe<'precio'> | null, nombre: string): string {
  if (d === null) return `Precio especial para ${nombre}`;
  if (d.nuevo === null) return `Quitar el precio especial de ${nombre}`;
  return `Precio especial de ${formatearPesos(d.nuevo)} para ${nombre}`;
}

function resumenDePrecio(s: Solicitud, d: DetalleDe<'precio'> | null): Resumen {
  const titulo = tituloDePrecio(d, nombreDelSocio(s));
  if (d === null || d.plan === null) return { titulo, detalle: null };
  return {
    titulo,
    detalle: `Plan ${d.plan.nombre}: ${formatearPesos(d.plan.precio)}. Hoy paga ${formatearPesos(d.actual ?? d.plan.precio)}.`,
  };
}

function resumenDeCongelar(s: Solicitud, d: DetalleDe<'congelar'> | null): Resumen {
  const titulo = `Congelar la membresía de ${nombreDelSocio(s)}`;
  if (d === null) return { titulo, detalle: null };
  return {
    titulo: `${titulo} desde el ${fecha(d.desde)}`,
    detalle:
      d.vencimiento === null
        ? null
        : `Vence el ${fecha(d.vencimiento)}; al reactivar se corre por los días congelados.`,
  };
}

function resumenDeReactivar(s: Solicitud, d: DetalleDe<'reactivar'> | null): Resumen {
  const titulo = `Reactivar la membresía de ${nombreDelSocio(s)}`;
  if (
    d === null ||
    d.dias === null ||
    d.vencimientoAntes === null ||
    d.vencimientoDespues === null
  ) {
    return { titulo, detalle: null };
  }
  if (d.dias === 0) {
    return {
      titulo,
      detalle: `No hay días congelados: el vencimiento sigue el ${fecha(d.vencimientoAntes)}.`,
    };
  }
  return {
    titulo,
    detalle: `Estuvo congelada ${dias(d.dias)}: el vencimiento pasa del ${fecha(d.vencimientoAntes)} al ${fecha(d.vencimientoDespues)}.`,
  };
}

const ingresosEn = (n: number) => (n === 1 ? '1 ingreso' : `${String(n)} ingresos`);

/** Entre qué fechas vino: lo que no se cobraría, desde que se congela o lo que corre la fecha. */
function textoDeIngresos(d: DetalleDe<'vencimiento'>): string | null {
  if (d.ingresos === null || d.ingresos === 0) return null;
  const desde = d.desde ?? d.vencimientoAntes;
  const hasta = d.hasta ?? d.vencimientoDespues;
  if (desde === null) return null;
  const cuando =
    hasta === null ? `desde el ${fecha(desde)}` : `entre el ${fecha(desde)} y el ${fecha(hasta)}`;
  return `Registra ${ingresosEn(d.ingresos)} ${cuando}.`;
}

function tituloDeVencimiento(d: DetalleDe<'vencimiento'>, nombre: string): string {
  if (d.opcion === 'fecha' && d.vencimientoDespues !== null) {
    return `Cambiar el vencimiento de ${nombre} al ${fecha(d.vencimientoDespues)}`;
  }
  if (d.opcion === 'congelar' && d.desde !== null) {
    return `Congelar la membresía de ${nombre} desde el ${fecha(d.desde)}`;
  }
  if (d.desde !== null && d.hasta !== null) {
    return `No cobrar a ${nombre} del ${fecha(d.desde)} al ${fecha(d.hasta)}`;
  }
  return `Cambiar el vencimiento de ${nombre}`;
}

/** Cuánto se corre la fecha: es lo que no se cobrará, también lo que aún no se debe. */
function textoDeCorrimiento(antes: string, despues: string): string {
  const corre = diferenciaEnDias(despues as FechaISO, antes as FechaISO);
  if (corre === 0) return '';
  return corre > 0 ? ` (${dias(corre)} más)` : ` (${dias(-corre)} menos)`;
}

function textoDeVencimientos(d: DetalleDe<'vencimiento'>): string | null {
  if (d.vencimientoAntes === null) return null;
  const vence = `Vence el ${fecha(d.vencimientoAntes)}`;
  if (d.opcion === 'congelar') return `${vence}; al reactivar se corre por los días congelados.`;
  if (d.vencimientoDespues === null) return `${vence}.`;
  return `${vence}; quedará el ${fecha(d.vencimientoDespues)}${textoDeCorrimiento(d.vencimientoAntes, d.vencimientoDespues)}.`;
}

/** Cómo queda y lo que se deja de cobrar; resuelta, la solicitud solo dice lo pedido. */
function detalleDeVencimiento(d: DetalleDe<'vencimiento'>): string | null {
  const lineas: string[] = [];
  const vencimientos = textoDeVencimientos(d);
  if (vencimientos !== null) lineas.push(vencimientos);
  if (d.dejaDeCobrar !== null && d.dejaDeCobrar > 0) {
    lineas.push(`De lo que debe hoy, dejaría de cobrar ${formatearPesos(d.dejaDeCobrar)}.`);
  }
  const ingresos = textoDeIngresos(d);
  if (ingresos !== null) lineas.push(ingresos);
  return lineas.length === 0 ? null : lineas.join(' ');
}

function resumenDeVencimiento(s: Solicitud, d: DetalleDe<'vencimiento'> | null): Resumen {
  if (d === null)
    return { titulo: `Cambiar el vencimiento de ${nombreDelSocio(s)}`, detalle: null };
  return { titulo: tituloDeVencimiento(d, nombreDelSocio(s)), detalle: detalleDeVencimiento(d) };
}

/** Qué se haría si se aprueba, con los datos de hoy. */
export function resumenDeSolicitud(s: Solicitud): Resumen {
  const detalle = s.detalle ?? null;
  switch (s.tipo) {
    case 'autorizar_ingreso':
      return { titulo: `Autorizar el ingreso de ${nombreDelSocio(s)}`, detalle: null };
    case 'crear_plan':
    case 'editar_plan':
      return resumenDePlan(s, detalle?.clase === 'plan' ? detalle : null);
    case 'precio_especial':
      return resumenDePrecio(s, detalle?.clase === 'precio' ? detalle : null);
    case 'congelar':
      return resumenDeCongelar(s, detalle?.clase === 'congelar' ? detalle : null);
    case 'reactivar':
      return resumenDeReactivar(s, detalle?.clase === 'reactivar' ? detalle : null);
    case 'congelar_con_deuda':
    case 'cambiar_vencimiento':
      return resumenDeVencimiento(s, detalle?.clase === 'vencimiento' ? detalle : null);
    case 'anular_pago':
      if (s.pago === null)
        return { titulo: `Anular un pago de ${nombreDelSocio(s)}`, detalle: null };
      return {
        titulo: `Anular el pago de ${formatearPesos(s.pago.monto)} del ${fecha(s.pago.fechaPago)} de ${nombreDelSocio(s)}`,
        detalle: `El vencimiento volverá al ${fecha(s.pago.vencimientoAnterior)}.`,
      };
  }
}

/** Cuánto falta para que venza una solicitud pendiente, en palabras. */
export function tiempoRestante(venceEn: string, ahora: number): string {
  const minutos = Math.max(0, Math.ceil((new Date(venceEn).getTime() - ahora) / 60_000));
  if (minutos < 60) return `Vence en ${String(minutos)} min`;
  const horas = Math.floor(minutos / 60);
  return `Vence en ${String(horas)} h`;
}
