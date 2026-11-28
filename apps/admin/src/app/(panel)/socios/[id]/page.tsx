'use client';

import {
  esquemaHistorialPagos,
  esquemaSocioDetalle,
  formatearFecha,
  formatearPesos,
  formatearRut,
  formatearTelefono,
  tienePermiso,
  type FechaISO,
  type Pago,
  type SocioDetalle,
  TEXTO_SEXO,
} from '@corexa/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { BotonWhatsapp } from '@/components/boton-whatsapp';
import { FormularioSocio } from '@/components/formulario-socio';
import { DialogoAnularPago } from '@/components/pagos/dialogo-anular-pago';
import {
  DialogoRegistrarPago,
  type RespuestaPago,
} from '@/components/pagos/dialogo-registrar-pago';
import { HistorialDePagos } from '@/components/pagos/historial-pagos';
import { useAvisos } from '@/components/ui/avisos';
import { AsignarPlan } from '@/components/socios/asignar-plan';
import { AsistenciaDelSocio } from '@/components/socios/asistencia-socio';
import { CodigoDeAcceso } from '@/components/socios/codigo-socio';
import { Congelamiento } from '@/components/socios/congelamiento';
import { PrecioEspecial } from '@/components/socios/precio-especial';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina, Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { useSesion } from '@/lib/sesion';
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
  const historial = useConsulta(
    () => pedir(`/v1/socios/${id}/pagos`, { esquema: esquemaHistorialPagos }),
    `pagos-${id}`,
  );
  const { usuario } = useSesion();
  // Registrar y anular devuelven la ficha al día: se usa sin volver a cargar la página,
  // para no perder el foco ni mostrar el esqueleto.
  const [actualizado, setActualizado] = useState<SocioDetalle | null>(null);
  const socio = actualizado?.id === id ? actualizado : datos?.socio;
  const [registrando, setRegistrando] = useState(false);
  const [porAnular, setPorAnular] = useState<Pago | null>(null);
  const [focosAlHistorial, setFocosAlHistorial] = useState(0);
  const [falloAnulacion, setFalloAnulacion] = useState(false);
  // Descarta una ficha pedida antes de un cambio más nuevo.
  const versionFicha = useRef(0);
  const tituloHistorial = useRef<HTMLHeadingElement>(null);
  const puedeRegistrar = usuario !== null && tienePermiso(usuario.rol, 'pagos.registrar');
  const puedeAnular = usuario !== null && tienePermiso(usuario.rol, 'pagos.anular');

  // El botón "Anular" desaparece al anular o al recargar el historial: el foco pasa a su
  // título. Este efecto corre después de que el diálogo (un hijo) ya se cerró.
  useEffect(() => {
    if (focosAlHistorial > 0) tituloHistorial.current?.focus();
  }, [focosAlHistorial]);

  function aplicarPago(respuesta: RespuestaPago) {
    versionFicha.current += 1;
    setActualizado(respuesta.socio);
    historial.recargar();
  }

  // Tras un error el pago pudo haberse guardado o anulado: se vuelve a pedir todo. No se
  // usa recargar() del socio, que desmontaría el diálogo y su mensaje.
  async function refrescarTrasError() {
    versionFicha.current += 1;
    const version = versionFicha.current;
    historial.recargar();
    try {
      const { socio: alDia } = await pedir(`/v1/socios/${id}`, { esquema: respuesta });
      if (version === versionFicha.current) setActualizado(alDia);
    } catch {
      // Sin conexión: el diálogo ya pide revisar antes de reintentar.
    }
  }

  useEffect(() => {
    if (socio !== undefined) document.title = `${socio.nombre} ${socio.apellido} · COREXA Gym`;
  }, [socio]);

  async function guardar(cambios: unknown) {
    await pedir(`/v1/socios/${id}`, { metodo: 'PUT', cuerpo: cambios, esquema: respuesta });
    avisar('Cambios guardados.');
    setEditando(false);
    setPendienteDesactivar(null);
    versionFicha.current += 1;
    setActualizado(null);
    recargar();
  }

  const renovacion =
    socio?.membresia !== undefined &&
    socio.membresia !== null &&
    (socio.estadoCobranza === 'vencido' ||
      socio.estadoCobranza === 'moroso' ||
      socio.estadoCobranza === 'por_vencer')
      ? socio.precioRenovacion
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
                <>
                  {puedeRegistrar && socio.membresia?.estado === 'activa' && (
                    <Boton
                      onClick={() => {
                        setRegistrando(true);
                      }}
                    >
                      Registrar pago
                    </Boton>
                  )}
                  <Boton
                    variante="secundario"
                    onClick={() => {
                      setEditando(true);
                    }}
                  >
                    Editar datos
                  </Boton>
                </>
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
                  <>
                    <p className="text-text-strong">Este socio no tiene una membresía vigente.</p>
                    <AsignarPlan
                      socioId={id}
                      alAsignar={(alDia) => {
                        versionFicha.current += 1;
                        setActualizado(alDia);
                      }}
                    />
                  </>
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
                  La renovación pendiente es lo que paga al renovar, como referencia.
                </p>
                {socio.membresia !== null && (
                  <PrecioEspecial
                    socioId={id}
                    membresia={socio.membresia}
                    alCambiar={(alDia) => {
                      versionFicha.current += 1;
                      setActualizado(alDia);
                    }}
                  />
                )}
                {socio.membresia !== null && (
                  <Congelamiento
                    socioId={id}
                    membresia={socio.membresia}
                    alCambiar={(alDia) => {
                      versionFicha.current += 1;
                      setActualizado(alDia);
                    }}
                  />
                )}
                {usuario !== null && usuario.gimnasio !== null && (
                  <BotonWhatsapp socio={socio} gimnasio={usuario.gimnasio.nombre} />
                )}
              </Tarjeta>
              <Tarjeta>
                <dl className="grid gap-4">
                  <Dato etiqueta="RUT">{formatearRut(socio.rut)}</Dato>
                  <Dato etiqueta="Teléfono">{formatearTelefono(socio.telefono)}</Dato>
                  <Dato etiqueta="Correo">{socio.email ?? 'Sin correo'}</Dato>
                  {socio.fechaIngreso !== null && (
                    <Dato etiqueta="Socio desde">
                      {formatearFecha(socio.fechaIngreso as FechaISO)}
                    </Dato>
                  )}
                  {socio.sexo !== null && <Dato etiqueta="Sexo">{TEXTO_SEXO[socio.sexo]}</Dato>}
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

          {!editando && (
            <div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
              <AsistenciaDelSocio socioId={id} />
              <CodigoDeAcceso socioId={id} />
            </div>
          )}

          {!editando && puedeRegistrar && (
            <HistorialDePagos
              datos={historial.datos}
              error={historial.error}
              cargando={historial.cargando}
              reintentar={historial.recargar}
              puedeAnular={puedeAnular}
              alAnular={setPorAnular}
              refTitulo={tituloHistorial}
            />
          )}

          <DialogoRegistrarPago
            abierto={registrando}
            socio={socio}
            alCerrar={() => {
              setRegistrando(false);
            }}
            alRegistrar={(respuesta) => {
              setRegistrando(false);
              aplicarPago(respuesta);
              const vence = formatearFecha(respuesta.pago.vencimientoNuevo as FechaISO);
              avisar(`Pago registrado. Nuevo vencimiento: ${vence}.`);
            }}
            alFallar={() => {
              void refrescarTrasError();
            }}
          />
          <DialogoAnularPago
            pago={porAnular}
            alCerrar={() => {
              setPorAnular(null);
              if (falloAnulacion) {
                setFalloAnulacion(false);
                setFocosAlHistorial((n) => n + 1);
              }
            }}
            alAnular={(respuesta) => {
              setPorAnular(null);
              setFalloAnulacion(false);
              aplicarPago(respuesta);
              setFocosAlHistorial((n) => n + 1);
              avisar('Pago anulado.');
            }}
            alFallar={() => {
              setFalloAnulacion(true);
              void refrescarTrasError();
            }}
          />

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
