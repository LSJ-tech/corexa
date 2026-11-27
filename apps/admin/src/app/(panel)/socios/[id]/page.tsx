'use client';

import {
  esquemaSocioDetalle,
  formatearFecha,
  formatearPesos,
  formatearRut,
  formatearTelefono,
  type FechaISO,
} from '@corexa/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { FormularioSocio } from '@/components/formulario-socio';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina, Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

const respuesta = z.object({ socio: esquemaSocioDetalle });

function Dato({ etiqueta, children }: Readonly<{ etiqueta: string; children: ReactNode }>) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-sm text-text-muted">{etiqueta}</dt>
      <dd className="cifras font-medium text-text-titulo">{children}</dd>
    </div>
  );
}

function fechaHora(iso: string | null): string {
  if (iso === null) return '';
  return new Date(iso)
    .toLocaleDateString('es-CL', { timeZone: 'America/Santiago' })
    .replaceAll('/', '-');
}

export default function DetalleSocio() {
  const { id } = useParams<{ id: string }>();
  const { avisar } = useAvisos();
  const [editando, setEditando] = useState(false);
  const [pendienteDesactivar, setPendienteDesactivar] = useState<unknown>(null);
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(`/v1/socios/${id}`, { esquema: respuesta }),
    `socio-${id}`,
  );
  const socio = datos?.socio;

  useEffect(() => {
    if (socio !== undefined) document.title = `${socio.nombre} ${socio.apellido} · COREXA Gym`;
  }, [socio]);

  async function guardar(cambios: unknown) {
    await pedir(`/v1/socios/${id}`, { metodo: 'PUT', cuerpo: cambios, esquema: respuesta });
    avisar('Cambios guardados.');
    setEditando(false);
    setPendienteDesactivar(null);
    recargar();
  }

  const renovacion =
    socio?.membresia !== undefined &&
    socio.membresia !== null &&
    (socio.estadoCobranza === 'vencido' ||
      socio.estadoCobranza === 'moroso' ||
      socio.estadoCobranza === 'por_vencer')
      ? socio.membresia.plan.precio
      : null;

  return (
    <>
      <p className="mb-2">
        <Link href="/socios" className="text-sm font-medium text-brand-primary hover:underline">
          ← Volver a socios
        </Link>
      </p>
      {cargando && <Esqueleto filas={4} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {socio !== undefined && !cargando && (
        <>
          <EncabezadoPagina
            titulo={`${socio.nombre} ${socio.apellido}`}
            acciones={
              !editando && (
                <Boton
                  variante="secundario"
                  onClick={() => {
                    setEditando(true);
                  }}
                >
                  Editar datos
                </Boton>
              )
            }
          />
          {editando ? (
            <Tarjeta>
              <FormularioSocio
                socio={socio}
                alCancelar={() => {
                  setEditando(false);
                }}
                alGuardar={async (cambios) => {
                  // Desactivar a un socio es sensible: se confirma antes de guardar.
                  if (socio.activo && !(cambios as { activo: boolean }).activo) {
                    setPendienteDesactivar(cambios);
                    return;
                  }
                  await guardar(cambios);
                }}
              />
            </Tarjeta>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
              <Tarjeta>
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <EtiquetaEstado estado={socio.activo ? socio.estadoCobranza : 'inactivo'} />
                  {renovacion !== null && (
                    <span className="text-sm font-semibold text-text-titulo">
                      Renovación pendiente: {formatearPesos(renovacion)}
                    </span>
                  )}
                </div>
                {socio.membresia === null ? (
                  <p className="text-text-strong">Este socio no tiene una membresía vigente.</p>
                ) : (
                  <dl className="grid grid-cols-2 gap-4">
                    <Dato etiqueta="Plan">{socio.membresia.plan.nombre}</Dato>
                    <Dato etiqueta="Precio del plan">
                      {formatearPesos(socio.membresia.plan.precio)}
                    </Dato>
                    <Dato etiqueta="Inicio">
                      {formatearFecha(socio.membresia.inicio as FechaISO)}
                    </Dato>
                    <Dato etiqueta="Vencimiento">
                      {formatearFecha(socio.membresia.vencimiento as FechaISO)}
                    </Dato>
                  </dl>
                )}
                <p className="mt-4 text-sm text-text-muted">
                  La renovación pendiente es el precio vigente del plan, como referencia. El
                  registro de pagos llega en el siguiente sprint.
                </p>
              </Tarjeta>
              <Tarjeta>
                <dl className="grid gap-4">
                  <Dato etiqueta="RUT">{formatearRut(socio.rut)}</Dato>
                  <Dato etiqueta="Teléfono">{formatearTelefono(socio.telefono)}</Dato>
                  <Dato etiqueta="Correo">{socio.email ?? 'Sin correo'}</Dato>
                  {socio.fechaNacimiento !== null && (
                    <Dato etiqueta="Fecha de nacimiento">
                      {formatearFecha(socio.fechaNacimiento as FechaISO)}
                    </Dato>
                  )}
                  <Dato etiqueta="Avisos por WhatsApp">
                    {socio.aceptaWhatsapp
                      ? `Autorizado el ${fechaHora(socio.aceptaWhatsappEn)}`
                      : 'No autorizado'}
                  </Dato>
                  <Dato etiqueta="Avisos por correo">
                    {socio.aceptaCorreo
                      ? `Autorizado el ${fechaHora(socio.aceptaCorreoEn)}`
                      : 'No autorizado'}
                  </Dato>
                </dl>
              </Tarjeta>
            </div>
          )}

          <Dialogo
            abierto={pendienteDesactivar !== null}
            titulo="¿Desactivar este socio?"
            alCerrar={() => {
              setPendienteDesactivar(null);
            }}
          >
            <p className="mb-6 text-text-strong">
              Dejará de aparecer en el listado de socios activos y no recibirá avisos. Sus datos y
              su historial se conservan, y puedes volver a activarlo cuando quieras.
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Boton
                variante="secundario"
                onClick={() => {
                  setPendienteDesactivar(null);
                }}
              >
                Cancelar
              </Boton>
              <Boton
                variante="peligro"
                onClick={() => {
                  void guardar(pendienteDesactivar);
                }}
              >
                Desactivar socio
              </Boton>
            </div>
          </Dialogo>
        </>
      )}
    </>
  );
}
