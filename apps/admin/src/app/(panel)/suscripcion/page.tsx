'use client';

import {
  describirVigencia,
  esquemaMiSuscripcion,
  formatearFecha,
  formatearPesos,
  type FechaISO,
} from '@corexa/shared';
import { useEffect, useState } from 'react';
import { EtiquetaSuscripcion } from '@/components/plataforma/etiqueta-suscripcion';
import { plural } from '@/components/plataforma/formato';
import { DialogoAviso } from '@/components/suscripcion/dialogo-aviso';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { Tarjeta, TituloPanel, EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

export default function PaginaMiSuscripcion() {
  const { avisar } = useAvisos();
  const [avisando, setAvisando] = useState(false);
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/suscripcion', { esquema: esquemaMiSuscripcion }),
    'mi-suscripcion',
  );

  useEffect(() => {
    document.title = 'Mi suscripción · Corexa Gym';
  }, []);

  const hoy = datos?.hoy as FechaISO | undefined;
  const suscripcion = datos?.suscripcion ?? null;
  const pendiente = datos?.avisos.find((aviso) => aviso.estado === 'pendiente');
  const rechazado =
    pendiente === undefined && datos?.avisos[0]?.estado === 'rechazado'
      ? datos.avisos[0]
      : undefined;
  const debePagar =
    suscripcion?.estado === 'vencida' ||
    suscripcion?.estado === 'por_vencer' ||
    suscripcion?.estado === 'sin_pago';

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
              {suscripcion.estado === 'vencida' && (
                <p className="mt-3 text-sm font-medium text-estado-vencido">
                  Tu mensualidad está vencida. Transfiere y avísanos para que la registremos.
                </p>
              )}
              {pendiente === undefined && suscripcion.estado !== 'cancelada' && (
                <div className="mt-4">
                  <Boton
                    variante={debePagar ? 'primario' : 'secundario'}
                    onClick={() => {
                      setAvisando(true);
                    }}
                  >
                    Ya transferí
                  </Boton>
                </div>
              )}
            </Tarjeta>

            <Tarjeta>
              <TituloPanel titulo="Cómo pagar" />
              {datos.datosTransferencia === null ? (
                <p className="mt-3 text-text-strong">
                  Todavía no hay datos de transferencia cargados. Pídelos a quien te contactó de
                  COREXA.
                </p>
              ) : (
                <>
                  <p className="mt-3 text-sm text-text-muted">Transfiere a esta cuenta:</p>
                  <pre className="mt-2 whitespace-pre-wrap rounded-control bg-surface p-3 font-sans text-sm text-text-titulo">
                    {datos.datosTransferencia}
                  </pre>
                  {suscripcion.proximoPago !== null && (
                    <p className="cifras mt-3 text-sm text-text-strong">
                      Próximo pago: <strong>{formatearPesos(suscripcion.proximoPago.monto)}</strong>
                      , cubre hasta el{' '}
                      {formatearFecha(suscripcion.proximoPago.cubreHasta as FechaISO)}
                    </p>
                  )}
                  <p className="cifras mt-1 text-sm text-text-strong">
                    Precio mensual: <strong>{formatearPesos(suscripcion.precioMensual)}</strong>
                  </p>
                  <p className="mt-1 text-sm text-text-muted">
                    Después de transferir, usa “Ya transferí” para avisarnos.
                  </p>
                </>
              )}
            </Tarjeta>
          </div>

          <Tarjeta>
            <TituloPanel titulo="Tus pagos" />
            {datos.pagos.length === 0 ? (
              <p className="mt-2 text-text-strong">Todavía no hay pagos registrados.</p>
            ) : (
              <ul className="mt-3 divide-y divide-borde">
                {datos.pagos.map((pago) => (
                  <li key={pago.id} className="flex flex-col gap-0.5 py-3 text-sm">
                    <span className="cifras font-semibold text-text-titulo">
                      {formatearPesos(pago.monto)} · {plural(pago.meses, 'mes', 'meses')}
                    </span>
                    <span className="text-text-muted">
                      Transferido el {formatearFecha(pago.fechaPago as FechaISO)} · pagado hasta el{' '}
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
    </>
  );
}
