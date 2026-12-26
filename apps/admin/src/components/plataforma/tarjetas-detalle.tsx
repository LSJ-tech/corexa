import {
  describirVigencia,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  TEXTO_PROBLEMA_WHATSAPP_COREXA,
  type DetalleGimnasioPlataforma,
  type FechaISO,
  type FilaPlataforma,
  type PagoSuscripcion,
  type Suscripcion,
} from '@corexa/shared';
import type { ReactNode } from 'react';
import { Boton } from '@/components/ui/boton';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { EtiquetaSuscripcion } from './etiqueta-suscripcion';
import { haceCuanto, haceCuantoInstante, origenDelPago, plural } from './formato';

function Dato({ titulo, children }: Readonly<{ titulo: string; children: ReactNode }>) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-sm text-text-muted">{titulo}</dt>
      <dd className="text-sm font-medium text-text-titulo">{children}</dd>
    </div>
  );
}

type UltimoAviso = DetalleGimnasioPlataforma['ultimoAviso'];

/** Qué correo de vencimiento salió último. La fecha no se corta en sus guiones. */
function TextoUltimoAviso({ aviso }: Readonly<{ aviso: UltimoAviso }>) {
  if (aviso === null) return 'Todavía no se le ha enviado ninguno';
  const de = aviso.tipo === 'prueba' ? 'fin de la prueba' : 'vencimiento';
  return (
    <>
      Aviso de {de} enviado el{' '}
      <span className="whitespace-nowrap">
        {formatearFecha(hoyEnChile(new Date(aviso.enviadoEn)))}
      </span>
    </>
  );
}

interface AccionesSuscripcion {
  alEditar: () => void;
  alPagar: () => void;
  alSuspender: () => void;
  alReactivar: () => void;
  alCancelar: () => void;
}

/** El plan del gimnasio, hasta cuándo está pagado y lo que se puede hacer con su suscripción. */
export function TarjetaSuscripcion({
  suscripcion,
  ultimoAviso,
  hoy,
  acciones,
}: Readonly<{
  suscripcion: Suscripcion | null;
  ultimoAviso: UltimoAviso;
  hoy: FechaISO;
  acciones: AccionesSuscripcion;
}>) {
  if (suscripcion === null) {
    return (
      <Tarjeta>
        <TituloPanel titulo="Suscripción" />
        <p className="mt-2 text-text-strong">
          Este gimnasio todavía no tiene un plan. Asígnale uno para llevar su prueba y sus pagos.
        </p>
        <div className="mt-4">
          <Boton onClick={acciones.alEditar}>Asignar plan</Boton>
        </div>
      </Tarjeta>
    );
  }
  const cerrada = suscripcion.estado === 'suspendida' || suscripcion.estado === 'cancelada';
  return (
    <Tarjeta>
      <TituloPanel titulo="Suscripción">
        <EtiquetaSuscripcion estado={suscripcion.estado} />
      </TituloPanel>
      {suscripcion.corresponderiaSuspender && (
        <output className="mt-3 block rounded-control bg-estado-vencido-fondo px-3 py-2 text-sm font-medium text-estado-vencido">
          Lleva {plural(suscripcion.diasDeAtraso, 'día', 'días')} sin pagar. Corresponde revisar si
          se suspende; el sistema no lo hace solo.
        </output>
      )}
      <dl className="mt-4 grid gap-4 sm:grid-cols-2">
        <Dato titulo="Plan">{suscripcion.plan.nombre}</Dato>
        <Dato titulo="Precio mensual">
          <span className="cifras">{formatearPesos(suscripcion.precioMensual)}</span>
          {suscripcion.motivoPrecio !== null && (
            <span className="block font-normal text-text-muted">{suscripcion.motivoPrecio}</span>
          )}
        </Dato>
        <Dato titulo="Vigencia">
          {describirVigencia({
            estado: suscripcion.estado,
            pruebaHasta: suscripcion.pruebaHasta as FechaISO | null,
            vigenteHasta: suscripcion.vigenteHasta as FechaISO | null,
            hoy,
          })}
        </Dato>
        <Dato titulo="Día de cobro">
          {suscripcion.diaCobro === null
            ? 'Se fija con el primer pago'
            : `El ${suscripcion.diaCobro} de cada mes`}
        </Dato>
        <Dato titulo="Último aviso por correo">
          <TextoUltimoAviso aviso={ultimoAviso} />
        </Dato>
        {suscripcion.pruebaHasta !== null && (
          <Dato titulo="Prueba gratis hasta">
            {formatearFecha(suscripcion.pruebaHasta as FechaISO)}
          </Dato>
        )}
        {suscripcion.referidoPor !== null && (
          <Dato titulo="Lo recomendó">{suscripcion.referidoPor.nombre}</Dato>
        )}
        {suscripcion.estado === 'suspendida' && suscripcion.motivoSuspension !== null && (
          <Dato titulo="Motivo de la suspensión">{suscripcion.motivoSuspension}</Dato>
        )}
        {suscripcion.estado === 'cancelada' && suscripcion.motivoCancelacion !== null && (
          <Dato titulo="Motivo de la cancelación">{suscripcion.motivoCancelacion}</Dato>
        )}
        {suscripcion.notas !== null && <Dato titulo="Notas">{suscripcion.notas}</Dato>}
      </dl>
      <div className="mt-5 flex flex-wrap gap-2">
        {suscripcion.estado !== 'cancelada' && (
          <Boton onClick={acciones.alPagar}>Registrar pago</Boton>
        )}
        {suscripcion.estado !== 'cancelada' && (
          <Boton variante="secundario" onClick={acciones.alEditar}>
            Editar suscripción
          </Boton>
        )}
        {cerrada ? (
          <Boton variante="secundario" onClick={acciones.alReactivar}>
            Reactivar
          </Boton>
        ) : (
          <>
            <Boton variante="secundario" onClick={acciones.alSuspender}>
              Suspender
            </Boton>
            <Boton variante="secundario" onClick={acciones.alCancelar}>
              Cancelar suscripción
            </Boton>
          </>
        )}
      </div>
    </Tarjeta>
  );
}

/** El estado del WhatsApp del gimnasio. Nunca su número ni sus claves. */
export function TarjetaWhatsapp({
  whatsapp,
}: Readonly<{ whatsapp: NonNullable<DetalleGimnasioPlataforma['whatsapp']> }>) {
  const { conectado, encendido, problema } = whatsapp;
  return (
    <Tarjeta>
      <TituloPanel titulo="WhatsApp" />
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
        <Dato titulo="Número">{conectado ? 'Conectado' : 'Sin conectar'}</Dato>
        <Dato titulo="Avisos">{encendido ? 'Encendido' : 'Apagado'}</Dato>
      </dl>
      {problema !== null && (
        <output className="mt-3 block rounded-control bg-estado-vencido-fondo px-3 py-2 text-sm font-medium text-estado-vencido">
          {TEXTO_PROBLEMA_WHATSAPP_COREXA[problema]}
        </output>
      )}
    </Tarjeta>
  );
}

/** Lo que el gimnasio te ha transferido. Solo se puede anular el último pago. */
export function TarjetaPagos({
  pagos,
  alAnular,
}: Readonly<{ pagos: PagoSuscripcion[]; alAnular: (pago: PagoSuscripcion) => void }>) {
  const ultimoVigente = pagos.find((pago) => !pago.anulado);
  return (
    <Tarjeta>
      <TituloPanel titulo="Pagos a COREXA" />
      {pagos.length === 0 ? (
        <p className="mt-2 text-text-strong">Todavía no registras ningún pago de este gimnasio.</p>
      ) : (
        <ul className="mt-3 divide-y divide-borde">
          {pagos.map((pago) => (
            <li key={pago.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="flex flex-col gap-0.5 text-sm">
                <span
                  className={`cifras font-semibold ${pago.anulado ? 'text-text-muted line-through' : 'text-text-titulo'}`}
                >
                  {formatearPesos(pago.monto)} ·{' '}
                  {pago.tipo === 'cambio_plan'
                    ? 'Cambio a plan Pro'
                    : plural(pago.meses, 'mes', 'meses')}
                </span>
                <span className="text-text-muted">
                  {origenDelPago(pago)} · pagado hasta el{' '}
                  {formatearFecha(pago.vigenteHasta as FechaISO)}
                </span>
                {(pago.referencia !== null || pago.documento !== null) && (
                  <span className="text-text-muted">
                    {[pago.referencia, pago.documento].filter(Boolean).join(' · ')}
                  </span>
                )}
                {pago.anulado && (
                  <span className="font-medium text-estado-moroso">
                    Anulado: {pago.motivoAnulacion}
                  </span>
                )}
              </div>
              {pago.id === ultimoVigente?.id && (
                <Boton
                  variante="secundario"
                  onClick={() => {
                    alAnular(pago);
                  }}
                >
                  <span>Anular</span>
                  <span className="sr-only"> el pago de {formatearPesos(pago.monto)}</span>
                </Boton>
              )}
            </li>
          ))}
        </ul>
      )}
    </Tarjeta>
  );
}

/** Cantidades de uso. Nunca datos de las personas ni el dinero que cobra el gimnasio. */
export function TarjetaUso({ uso, hoy }: Readonly<{ uso: FilaPlataforma['uso']; hoy: FechaISO }>) {
  const filas: [string, string][] = [
    ['Socios activos', String(uso.sociosActivos)],
    ['Al día', String(uso.alDia)],
    ['Por vencer', String(uso.porVencer)],
    ['Vencidos', String(uso.vencidos)],
    ['Morosos', String(uso.morosos)],
    ['Congelados', String(uso.congelados)],
    ['Con correo autorizado', String(uso.conCorreo)],
    ['Pagos de socios registrados', String(uso.pagos)],
    ['Ingresos a la sala (30 días)', String(uso.asistencias30d)],
    ['Último pago de un socio', haceCuanto(uso.ultimoPago, hoy, 'Ninguno')],
    ['Último ingreso a la sala', haceCuanto(uso.ultimaAsistencia, hoy, 'Ninguno')],
    ['El administrador entró', haceCuantoInstante(uso.adminUltimoLogin, hoy, 'Nunca')],
  ];
  return (
    <Tarjeta>
      <TituloPanel titulo="Cómo lo usan" />
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
        {filas.map(([titulo, valor]) => (
          <Dato key={titulo} titulo={titulo}>
            <span className="cifras">{valor}</span>
          </Dato>
        ))}
      </dl>
      <p className="mt-4 text-sm text-text-muted">
        Solo cantidades. COREXA no muestra datos de los socios ni lo que cobra cada gimnasio.
      </p>
    </Tarjeta>
  );
}
