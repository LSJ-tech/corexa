'use client';

import {
  describirVigencia,
  esquemaMiSuscripcion,
  formatearFecha,
  formatearPesos,
  type FechaISO,
  type MiSuscripcion as MiSuscripcionDatos,
} from '@corexa/shared';
import { Suspense, useEffect, useId, useState } from 'react';
import { EtiquetaSuscripcion } from '@/components/plataforma/etiqueta-suscripcion';
import { origenDelPago, plural } from '@/components/plataforma/formato';
import { CompararPlanes, LoQueIncluyeTuPlan } from '@/components/suscripcion/comparar-planes';
import { DatosTransferencia } from '@/components/suscripcion/datos-transferencia';
import { DialogoAviso } from '@/components/suscripcion/dialogo-aviso';
import { DialogoPedirPro } from '@/components/suscripcion/dialogo-pedir-pro';
import {
  AyudaPagarEnLinea,
  BotonPagarEnLinea,
  ResultadoPago,
  usePagoDeVuelta,
} from '@/components/suscripcion/pagar-en-linea';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { Tarjeta, TituloPanel, EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

/** En qué quedó el pedido del plan Pro. */
function EstadoPedidoPro({
  solicitud,
  puedePedirlo,
  planActual,
}: Readonly<{
  solicitud: MiSuscripcionDatos['solicitudPlan'];
  puedePedirlo: boolean;
  planActual: string;
}>) {
  return (
    <>
      {solicitud?.estado === 'pendiente' && (
        <output className="block rounded-control bg-brand-tinte px-3 py-2 text-sm font-medium text-text-titulo">
          Pediste el plan Pro. Estamos confirmando tu pago.
        </output>
      )}
      {solicitud?.estado === 'rechazada' && puedePedirlo && (
        <p
          role="alert"
          className="rounded-control bg-estado-vencido-fondo px-3 py-2 text-sm font-medium text-estado-vencido"
        >
          No pudimos confirmar tu pedido del plan Pro
          {solicitud.motivoRechazo === null ? '' : `: ${solicitud.motivoRechazo}`}. Puedes pedirlo
          de nuevo.
        </p>
      )}
      {solicitud?.estado === 'confirmada' && solicitud.planNombre === planActual && (
        <output className="block rounded-control bg-brand-tinte px-3 py-2 text-sm font-medium text-text-titulo">
          Ya estás en el plan {solicitud.planNombre}. Confirmamos tu pedido.
        </output>
      )}
    </>
  );
}

function MiSuscripcion() {
  const { avisar } = useAvisos();
  const [avisando, setAvisando] = useState(false);
  const [pidiendoPro, setPidiendoPro] = useState(false);
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/suscripcion', { esquema: esquemaMiSuscripcion }),
    'mi-suscripcion',
  );

  const { estado: vuelta, comprobarDeNuevo } = usePagoDeVuelta(recargar);
  const idAyudaPago = useId();

  useEffect(() => {
    document.title = 'Mi suscripción · Corexa Gym';
  }, []);

  const hoy = datos?.hoy as FechaISO | undefined;
  const suscripcion = datos?.suscripcion ?? null;
  const ofertaPro = datos?.ofertaPro ?? null;
  const solicitudPlan = datos?.solicitudPlan ?? null;
  const pendiente = datos?.avisos.find((aviso) => aviso.estado === 'pendiente');
  const rechazado =
    pendiente === undefined && datos?.avisos[0]?.estado === 'rechazado'
      ? datos.avisos[0]
      : undefined;
  const debePagar =
    suscripcion?.estado === 'vencida' ||
    suscripcion?.estado === 'por_vencer' ||
    suscripcion?.estado === 'sin_pago';
  // Mientras no se sepa en qué quedó su pago, no se le invita a pagar otra vez.
  const enRevision = vuelta === 'en_revision' || datos?.pagoEnLinea.enRevision === true;
  const esperaPago = vuelta === 'confirmando' || vuelta === 'sin_respuesta' || enRevision;
  const conBoton = datos?.pagoEnLinea.puede === true && !esperaPago;
  const puedeAvisar = pendiente === undefined && suscripcion?.estado !== 'cancelada';

  return (
    <>
      <EncabezadoPagina
        titulo="Mi suscripción"
        descripcion="Tu plan de Corexa Gym, hasta cuándo está pagado y cómo pagar."
      />
      {cargando && <Esqueleto filas={3} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && suscripcion === null && (
        <EstadoVacio
          titulo="Tu gimnasio todavía no tiene un plan asignado"
          descripcion="Cuando lo tengas, aquí verás hasta cuándo está pagado y cómo pagar."
        />
      )}
      {datos !== null && !cargando && suscripcion !== null && hoy !== undefined && (
        <div className="flex flex-col gap-4">
          {/* Con un pago en revisión se dice solo eso, salvo que el de ahora se haya pagado. */}
          {vuelta !== null && (!enRevision || vuelta === 'pagado') && (
            <ResultadoPago
              estado={vuelta}
              vigenteHasta={suscripcion.vigenteHasta}
              alComprobar={comprobarDeNuevo}
            />
          )}
          {enRevision && (
            <ResultadoPago estado="en_revision" vigenteHasta={suscripcion.vigenteHasta} />
          )}
          {pendiente !== undefined && (
            <output className="block rounded-control bg-brand-tinte px-3 py-2 text-sm font-medium text-text-titulo">
              Avisaste el {formatearFecha(pendiente.fechaPago as FechaISO)} que transferiste{' '}
              {formatearPesos(pendiente.monto)}. Estamos confirmando tu pago.
            </output>
          )}
          {rechazado !== undefined && (
            <p
              role="alert"
              className="rounded-control bg-estado-vencido-fondo px-3 py-2 text-sm font-medium text-estado-vencido"
            >
              No pudimos confirmar tu transferencia de {formatearPesos(rechazado.monto)} del{' '}
              {formatearFecha(rechazado.fechaPago as FechaISO)}
              {rechazado.motivoRechazo === null ? '' : `: ${rechazado.motivoRechazo}`}. Si ya
              pagaste, avísanos de nuevo con los datos correctos.
            </p>
          )}
          <EstadoPedidoPro
            solicitud={solicitudPlan}
            puedePedirlo={ofertaPro !== null}
            planActual={suscripcion.plan.nombre}
          />

          <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
            <Tarjeta>
              <TituloPanel titulo="Tu plan">
                <EtiquetaSuscripcion estado={suscripcion.estado} />
              </TituloPanel>
              <p className="mt-3 text-lg font-bold text-text-titulo">{suscripcion.plan.nombre}</p>
              <p className="cifras text-text-strong">
                {formatearPesos(suscripcion.precioMensual)} al mes
              </p>
              <p className="mt-2 text-sm text-text-muted">
                {describirVigencia({
                  estado: suscripcion.estado,
                  pruebaHasta: suscripcion.pruebaHasta as FechaISO | null,
                  vigenteHasta: suscripcion.vigenteHasta as FechaISO | null,
                  hoy,
                })}
              </p>
              {suscripcion.plan.topeSocios !== null && (
                <p className="mt-1 text-sm text-text-muted">
                  Incluye hasta {plural(suscripcion.plan.topeSocios, 'socio', 'socios')}.
                </p>
              )}
              {suscripcion.estado === 'vencida' && !esperaPago && (
                <p className="mt-3 text-sm font-medium text-estado-vencido">
                  {conBoton
                    ? 'Tu mensualidad está vencida. Págala con Mercado Pago, o transfiere y avísanos.'
                    : 'Tu mensualidad está vencida. Transfiere y avísanos para que la registremos.'}
                </p>
              )}
              {suscripcion.proximoPago !== null && (
                <p className="cifras mt-3 text-sm text-text-strong">
                  Próximo pago: <strong>{formatearPesos(suscripcion.proximoPago.monto)}</strong>,
                  cubre hasta el {formatearFecha(suscripcion.proximoPago.cubreHasta as FechaISO)}
                </p>
              )}
              {(conBoton || puedeAvisar) && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {conBoton && (
                    <BotonPagarEnLinea
                      variante={debePagar ? 'primario' : 'secundario'}
                      alConflicto={recargar}
                      idAyuda={idAyudaPago}
                    />
                  )}
                  {puedeAvisar && (
                    <Boton
                      variante={debePagar && !conBoton && !esperaPago ? 'primario' : 'secundario'}
                      onClick={() => {
                        setAvisando(true);
                      }}
                    >
                      Ya transferí
                    </Boton>
                  )}
                </div>
              )}
              {conBoton && <AyudaPagarEnLinea id={idAyudaPago} />}
            </Tarjeta>

            <Tarjeta>
              <TituloPanel titulo={conBoton ? 'Pagar por transferencia' : 'Cómo pagar'} />
              <div className="mt-3">
                <DatosTransferencia datos={datos.datosTransferencia} />
              </div>
              {datos.datosTransferencia !== null && (
                <>
                  <p className="cifras mt-3 text-sm text-text-strong">
                    Precio mensual: <strong>{formatearPesos(suscripcion.precioMensual)}</strong>
                  </p>
                  <p className="mt-1 text-sm text-text-muted">
                    Después de transferir, usa “Ya transferí” para avisarnos.
                  </p>
                </>
              )}
            </Tarjeta>
          </div>

          {ofertaPro !== null && (
            <CompararPlanes
              suscripcion={suscripcion}
              ofertaPro={ofertaPro}
              alPedir={
                solicitudPlan?.estado === 'pendiente'
                  ? null
                  : () => {
                      setPidiendoPro(true);
                    }
              }
            />
          )}

          {ofertaPro === null && suscripcion.plan.funciones.includes('cobro_en_linea') && (
            <LoQueIncluyeTuPlan suscripcion={suscripcion} />
          )}

          <Tarjeta>
            <TituloPanel titulo="Tus pagos" />
            {datos.pagos.length === 0 ? (
              <p className="mt-2 text-text-strong">Todavía no hay pagos registrados.</p>
            ) : (
              <ul className="mt-3 divide-y divide-borde">
                {datos.pagos.map((pago) => (
                  <li key={pago.id} className="flex flex-col gap-0.5 py-3 text-sm">
                    <span className="cifras font-semibold text-text-titulo">
                      {formatearPesos(pago.monto)} ·{' '}
                      {pago.tipo === 'cambio_plan'
                        ? 'Cambio a plan Pro'
                        : plural(pago.meses, 'mes', 'meses')}
                    </span>
                    <span className="text-text-muted">
                      {origenDelPago(pago)} · pagado hasta el{' '}
                      {formatearFecha(pago.vigenteHasta as FechaISO)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Tarjeta>
        </div>
      )}
      {suscripcion !== null && (
        <DialogoAviso
          abierto={avisando}
          precioMensual={suscripcion.precioMensual}
          proximoPago={suscripcion.proximoPago}
          alCerrar={() => {
            setAvisando(false);
          }}
          alEnviar={() => {
            setAvisando(false);
            avisar('Recibimos tu aviso. Confirmaremos tu pago.');
            recargar();
          }}
        />
      )}
      {ofertaPro !== null && (
        <DialogoPedirPro
          abierto={pidiendoPro}
          oferta={ofertaPro}
          datosTransferencia={datos?.datosTransferencia ?? null}
          alCerrar={() => {
            setPidiendoPro(false);
          }}
          alEnviar={(monto) => {
            setPidiendoPro(false);
            // El monto es el que quedó registrado en el servidor, no el que se veía en pantalla.
            avisar(
              monto > 0
                ? `Recibimos tu solicitud por ${formatearPesos(monto)}. Confirmaremos tu pago.`
                : 'Recibimos tu solicitud. Confirmaremos tu pago.',
            );
            recargar();
          }}
        />
      )}
    </>
  );
}

/** `useSearchParams` (la vuelta de Mercado Pago) pide un límite de Suspense. */
export default function PaginaMiSuscripcion() {
  return (
    <Suspense fallback={<Esqueleto filas={3} />}>
      <MiSuscripcion />
    </Suspense>
  );
}
