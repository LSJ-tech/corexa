'use client';

import {
  esquemaHistorialPagos,
  esquemaPlan,
  esquemaSocioDetalle,
  formatearFecha,
  etiquetaDeuda,
  formatearPesos,
  hoyEnChile,
  formatearRut,
  textoTelefono,
  tienePermiso,
  type FechaISO,
  type Pago,
  type Plan,
  type SocioDetalle,
  TEXTO_SEXO,
  puedePedir as rolPuedePedir,
} from '@corexa/shared';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { BotonWhatsapp } from '@/components/boton-whatsapp';
import { FormularioSocio } from '@/components/formulario-socio';
import { DialogoAnularPago } from '@/components/pagos/dialogo-anular-pago';
import {
  DialogoRegistrarPago,
  PanelRegistrarPago,
  tieneCobroAutomatico,
  type RespuestaPago,
} from '@/components/pagos/dialogo-registrar-pago';
import { HistorialDePagos } from '@/components/pagos/historial-pagos';
import { UltimoAviso } from '@/components/recordatorios/ultimo-aviso';
import { useAvisos } from '@/components/ui/avisos';
import { AsignarPlan } from '@/components/socios/asignar-plan';
import { AsistenciaDelSocio } from '@/components/socios/asistencia-socio';
import { CambiarPlan } from '@/components/socios/cambiar-plan';
import { CambiarVencimiento } from '@/components/socios/cambiar-vencimiento';
import { CodigoDeAcceso } from '@/components/socios/codigo-socio';
import { TarjetaCobroAutomatico } from '@/components/socios/cobro-automatico';
import { InvitarCobroAutomatico } from '@/components/socios/invitar-cobro-automatico';
import { CompletarRut } from '@/components/socios/completar-rut';
import { Congelamiento } from '@/components/socios/congelamiento';
import { NacimientoYEdad } from '@/components/socios/edad';
import { CorreoDelMenor, diaDe, nombreYRelacion } from '@/components/datos-socio/autorizacion';
import { EliminarDatosSocio } from '@/components/socios/eliminar-datos';
import { EnlaceDePago, useEnlaceDePago } from '@/components/socios/enlace-pago';
import { PrecioEspecial } from '@/components/socios/precio-especial';
import { Vencimientos } from '@/components/socios/vencimientos';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';
import { useEsEscritorio } from '@/lib/usar-escritorio';

const respuesta = z.object({ socio: esquemaSocioDetalle });

function Dato({
  etiqueta,
  className = '',
  children,
}: Readonly<{ etiqueta: string; className?: string; children: ReactNode }>) {
  return (
    <div className={`flex flex-col gap-0.5 ${className}`}>
      <dt className="text-sm text-text-muted">{etiqueta}</dt>
      <dd className="cifras font-medium break-words text-text-titulo">{children}</dd>
    </div>
  );
}

const CASILLA = 'rounded-control border border-borde bg-white p-3';

/** El vencimiento toma el color del estado cuando hay algo que cobrar. */
const CASILLA_VENCE: Partial<Record<NonNullable<SocioDetalle['estadoCobranza']>, string>> = {
  por_vencer: 'rounded-control border border-solido-por-vencer bg-estado-por-vencer-fondo p-3',
  vencido: 'rounded-control border border-solido-vencido bg-estado-vencido-fondo p-3',
  moroso: 'rounded-control border border-solido-moroso bg-estado-moroso-fondo p-3',
};

const BOTON_CABECERA =
  'inline-flex min-h-11 items-center justify-center rounded-control px-4 text-sm font-semibold';

/** Quién es y cómo está: encabezado de la ficha. */
function Cabecera({ socio, children }: Readonly<{ socio: SocioDetalle; children: ReactNode }>) {
  const iniciales = `${socio.nombre.charAt(0)}${socio.apellido.charAt(0)}`.toUpperCase();
  return (
    <header className="sobre-oscuro flex flex-wrap items-center gap-4 rounded-tarjeta bg-brand-intenso p-4 text-white sm:p-5">
      <span
        aria-hidden="true"
        className="flex size-14 shrink-0 items-center justify-center rounded-full bg-brand-accent text-lg font-bold text-brand-deep"
      >
        {iniciales}
      </span>
      <div className="min-w-0 flex-1 basis-60">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-white">
            {socio.nombre} {socio.apellido}
          </h1>
          <EtiquetaEstado estado={socio.activo ? socio.estadoCobranza : 'inactivo'} />
        </div>
        <p className="cifras mt-1 flex flex-wrap gap-x-4 text-sm text-intenso-suave">
          {socio.rut !== null && <span>RUT {formatearRut(socio.rut)}</span>}
          <span>{textoTelefono(socio.telefono)}</span>
        </p>
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </header>
  );
}

/** Se muestra mientras el socio importado no tenga su RUT. */
function FaltaRut({
  socio,
  alCompletar,
}: Readonly<{ socio: SocioDetalle; alCompletar: () => void }>) {
  if (!socio.rutPendiente) return null;
  return (
    <Tarjeta className="flex flex-wrap items-center justify-between gap-3">
      <p className="font-semibold text-text-titulo">Falta el RUT de este socio</p>
      <CompletarRut socio={socio} alCompletar={alCompletar} />
    </Tarjeta>
  );
}

function fechaHora(iso: string | null): string {
  if (iso === null) return '';
  return new Date(iso)
    .toLocaleDateString('es-CL', { timeZone: 'America/Santiago' })
    .replaceAll('/', '-');
}

/** Lo que se muestra como "Renovación pendiente", o null si no hay nada que renovar. */
function renovacionDe(socio: SocioDetalle): number | null {
  const porRenovar =
    socio.estadoCobranza === 'vencido' ||
    socio.estadoCobranza === 'moroso' ||
    socio.estadoCobranza === 'por_vencer';
  return socio.membresia !== null && porRenovar ? socio.precioRenovacion : null;
}

function claseVencimiento(estado: SocioDetalle['estadoCobranza']): string {
  return (estado === null ? undefined : CASILLA_VENCE[estado]) ?? CASILLA;
}

function DatosMembresia({
  socio,
  membresia,
  plan,
}: Readonly<{
  socio: SocioDetalle;
  membresia: NonNullable<SocioDetalle['membresia']>;
  plan: Plan | undefined;
}>) {
  const conDiaDePago = Boolean(plan?.duracionMeses) && membresia.diaPago !== undefined;
  return (
    <dl className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Dato etiqueta="Plan" className={CASILLA}>
        {membresia.plan.nombre}
      </Dato>
      <Dato etiqueta="Precio del plan" className={CASILLA}>
        {formatearPesos(membresia.plan.precio)}
      </Dato>
      <Dato etiqueta="Inicio" className={CASILLA}>
        {formatearFecha(membresia.inicio as FechaISO)}
      </Dato>
      <Dato etiqueta="Vencimiento" className={claseVencimiento(socio.estadoCobranza)}>
        {formatearFecha(membresia.vencimiento as FechaISO)}
      </Dato>
      {conDiaDePago && (
        <Dato etiqueta="Día de pago" className={CASILLA}>
          {membresia.diaPago} de cada mes
        </Dato>
      )}
    </dl>
  );
}

/** Lo que se puede hacer con la membresía vigente. */
function AccionesDeMembresia({
  socio,
  membresia,
  plan,
  alCambiar,
  alPedir,
}: Readonly<{
  socio: SocioDetalle;
  membresia: NonNullable<SocioDetalle['membresia']>;
  plan: Plan | undefined;
  alCambiar: (alDia: SocioDetalle) => void;
  alPedir: () => void;
}>) {
  return (
    <>
      <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
        <CambiarPlan socioId={socio.id} membresia={membresia} alCambiar={alCambiar} />
        <CambiarVencimiento socio={socio} plan={plan} alCambiar={alCambiar} alPedir={alPedir} />
      </div>
      <PrecioEspecial socioId={socio.id} membresia={membresia} alCambiar={alCambiar} />
      <Congelamiento
        socio={socio}
        membresia={membresia}
        plan={plan}
        alCambiar={alCambiar}
        alPedir={alPedir}
      />
    </>
  );
}

/** La membresía y lo que se puede hacer con ella. */
function TarjetaMembresia({
  socio,
  plan,
  gimnasio,
  urlPago,
  alCambiar,
}: Readonly<{
  socio: SocioDetalle;
  plan: Plan | undefined;
  gimnasio: string | undefined;
  urlPago: string | undefined;
  alCambiar: (alDia: SocioDetalle) => void;
}>) {
  const renovacion = renovacionDe(socio);
  const { membresia } = socio;
  // Un pedido no cambia la ficha: se cuenta para volver a leer lo pendiente.
  const [pedidos, setPedidos] = useState(0);
  return (
    <Tarjeta>
      <TituloPanel titulo="Membresía">
        {renovacion !== null && (
          <span className="text-sm font-semibold text-text-titulo">
            {etiquetaDeuda(socio.mesesAdeudados)}: {formatearPesos(renovacion)}
          </span>
        )}
      </TituloPanel>
      {membresia === null ? (
        <>
          <p className="mt-3 text-text-strong">Este socio no tiene una membresía vigente.</p>
          <AsignarPlan socioId={socio.id} alAsignar={alCambiar} />
        </>
      ) : (
        <DatosMembresia socio={socio} membresia={membresia} plan={plan} />
      )}
      <p className="mt-3 text-sm text-text-muted">
        La renovación pendiente es lo que paga al renovar, como referencia.
      </p>
      {membresia !== null && (
        <AccionesDeMembresia
          socio={socio}
          membresia={membresia}
          plan={plan}
          alCambiar={alCambiar}
          alPedir={() => {
            setPedidos((n) => n + 1);
          }}
        />
      )}
      <Vencimientos
        socioId={socio.id}
        revision={`${membresia?.vencimiento ?? ''}-${membresia?.estado ?? ''}-${String(pedidos)}`}
      />
      {gimnasio !== undefined && (
        <BotonWhatsapp socio={socio} gimnasio={gimnasio} urlPago={urlPago} />
      )}
    </Tarjeta>
  );
}

function consentimiento(acepta: boolean, desde: string | null): string {
  return acepta ? `Autorizado el ${fechaHora(desde)}` : 'No autorizado';
}

/** A diferencia del permiso, dice si el propio socio pidió no recibirlos. */
function permisoDeCorreo(socio: SocioDetalle): string {
  if (socio.correoBajaEn === null) {
    return consentimiento(socio.aceptaCorreo, socio.aceptaCorreoEn);
  }
  const fecha = formatearFecha(hoyEnChile(new Date(socio.correoBajaEn)));
  return `Pidió no recibir correos el ${fecha}`;
}

/** Contacto, datos personales y permisos de aviso. */
function TarjetaDatos({ socio }: Readonly<{ socio: SocioDetalle }>) {
  const { autorizacionDatos } = socio;
  return (
    <Tarjeta>
      <TituloPanel titulo="Datos y avisos" />
      {autorizacionDatos !== null && (
        <p className="cifras mt-3 text-sm text-text-strong">
          Datos autorizados por{' '}
          {nombreYRelacion(autorizacionDatos.adulto, autorizacionDatos.relacion)} el{' '}
          {diaDe(autorizacionDatos.fecha)}
        </p>
      )}
      <CorreoDelMenor correo={autorizacionDatos?.correoMenor ?? null} />
      <dl className="mt-3 grid gap-3">
        <Dato etiqueta="Correo">{socio.email ?? 'Sin correo'}</Dato>
        {socio.fechaIngreso !== null && (
          <Dato etiqueta="Socio desde">{formatearFecha(socio.fechaIngreso as FechaISO)}</Dato>
        )}
        {socio.sexo !== null && <Dato etiqueta="Sexo">{TEXTO_SEXO[socio.sexo]}</Dato>}
        <Dato etiqueta="Fecha de nacimiento">
          {socio.fechaNacimiento === null ? (
            'Sin fecha'
          ) : (
            <NacimientoYEdad fecha={socio.fechaNacimiento} />
          )}
        </Dato>
        <Dato etiqueta="Avisos por WhatsApp">
          {consentimiento(socio.aceptaWhatsapp, socio.aceptaWhatsappEn)}
        </Dato>
        <Dato etiqueta="Avisos por correo">{permisoDeCorreo(socio)}</Dato>
        <Dato etiqueta="Último aviso automático">
          <UltimoAviso aviso={socio.ultimoRecordatorio} tieneCorreo={socio.email !== null} />
        </Dato>
      </dl>
    </Tarjeta>
  );
}

/** Lo que se iba a guardar al desactivar, y cómo avisarle al formulario del resultado. */
interface PendienteDesactivar {
  cambios: unknown;
  resolver: () => void;
  rechazar: (causa: unknown) => void;
}

function FichaSocio() {
  const { id } = useParams<{ id: string }>();
  // Se llega con ?cobrar=1 desde las listas: se va directo al cobro.
  const pideCobrar = useSearchParams().get('cobrar') === '1';
  const esEscritorio = useEsEscritorio();
  const router = useRouter();
  const { avisar } = useAvisos();
  const [editando, setEditando] = useState(false);
  const [pendienteDesactivar, setPendienteDesactivar] = useState<PendienteDesactivar | null>(null);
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
  const [registrando, setRegistrando] = useState(pideCobrar);
  // Cambia al registrar o anular: el cobro del costado parte de nuevo. Un envío fallido
  // no lo cambia, así su mensaje y su clave se conservan.
  const [ronda, setRonda] = useState(0);
  const [recienPagado, setRecienPagado] = useState(false);
  const [porAnular, setPorAnular] = useState<Pago | null>(null);
  const [focosAlHistorial, setFocosAlHistorial] = useState(0);
  const [falloAnulacion, setFalloAnulacion] = useState(false);
  // Descarta una ficha pedida antes de un cambio más nuevo.
  const versionFicha = useRef(0);
  const tituloHistorial = useRef<HTMLHeadingElement>(null);
  const puedeRegistrar = usuario !== null && tienePermiso(usuario.rol, 'pagos.registrar');
  const enlacePago = useEnlaceDePago(id, puedeRegistrar);
  const puedeAnular = usuario !== null && tienePermiso(usuario.rol, 'pagos.anular');
  // El entrenador no anula: pide la anulación y la aprueba el administrador.
  const puedePedirAnulacion = usuario !== null && rolPuedePedir(usuario.rol, 'anular_pago');

  // El botón "Anular" desaparece al anular o al recargar el historial: el foco pasa a su
  // título. Este efecto corre después de que el diálogo (un hijo) ya se cerró.
  useEffect(() => {
    if (focosAlHistorial > 0) tituloHistorial.current?.focus();
  }, [focosAlHistorial]);

  // La duración y las visitas por semana del plan no vienen en la ficha.
  const planes = useConsulta(
    () => pedir('/v1/planes', { esquema: z.object({ planes: z.array(esquemaPlan) }) }),
    `planes-ficha-${id}`,
  );

  function aplicarPago(respuesta: RespuestaPago) {
    versionFicha.current += 1;
    setRonda((n) => n + 1);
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
    if (socio !== undefined) document.title = `${socio.nombre} ${socio.apellido} · Corexa Gym`;
  }, [socio]);

  function cancelarDesactivar() {
    pendienteDesactivar?.resolver();
    setPendienteDesactivar(null);
  }

  function confirmarDesactivar() {
    if (pendienteDesactivar === null) return;
    const { cambios, resolver, rechazar } = pendienteDesactivar;
    setPendienteDesactivar(null);
    guardar(cambios).then(resolver, rechazar);
  }

  async function guardar(cambios: unknown) {
    await pedir(`/v1/socios/${id}`, { metodo: 'PUT', cuerpo: cambios, esquema: respuesta });
    avisar('Cambios guardados.');
    setEditando(false);
    versionFicha.current += 1;
    setActualizado(null);
    recargar();
  }

  const cobrable = puedeRegistrar && socio?.membresia?.estado === 'activa';
  const plan = planes.datos?.planes.find((p) => p.id === socio?.membresia?.plan.id);

  function pagoRegistrado(respuesta: RespuestaPago) {
    // Recargar la página no debe volver a abrir el cobro.
    if (pideCobrar) router.replace(`/socios/${id}`, { scroll: false });
    aplicarPago(respuesta);
    const vence = formatearFecha(respuesta.pago.vencimientoNuevo as FechaISO);
    avisar(`Pago registrado. Nuevo vencimiento: ${vence}.`);
  }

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
          {editando ? (
            <Tarjeta>
              <h1 className="mb-4 text-2xl font-bold tracking-tight">
                {socio.nombre} {socio.apellido}
              </h1>
              <FormularioSocio
                socio={socio}
                alCancelar={() => {
                  setEditando(false);
                }}
                alGuardar={async (cambios) => {
                  // Desactivar a un socio es sensible: se confirma antes de guardar.
                  if (socio.activo && !(cambios as { activo: boolean }).activo) {
                    // El formulario espera: así ve lo que la API responda al confirmar.
                    await new Promise<void>((resolver, rechazar) => {
                      setPendienteDesactivar({ cambios, resolver, rechazar });
                    });
                    return;
                  }
                  await guardar(cambios);
                }}
              />
            </Tarjeta>
          ) : (
            <div className="flex flex-col gap-4">
              <Cabecera socio={socio}>
                {cobrable && !esEscritorio && (
                  <button
                    type="button"
                    onClick={() => {
                      setRegistrando(true);
                    }}
                    className={`${BOTON_CABECERA} bg-white text-brand-intenso`}
                  >
                    Registrar pago
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setEditando(true);
                  }}
                  className={`${BOTON_CABECERA} border border-white/50 text-white hover:bg-white/10`}
                >
                  Editar datos
                </button>
              </Cabecera>

              <FaltaRut
                socio={socio}
                alCompletar={() => {
                  versionFicha.current += 1;
                  setActualizado(null);
                  recargar();
                }}
              />

              <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
                <div className="flex min-w-0 flex-col gap-4">
                  <TarjetaMembresia
                    socio={socio}
                    plan={plan}
                    gimnasio={usuario?.gimnasio?.nombre}
                    urlPago={enlacePago.urlPago}
                    alCambiar={(alDia) => {
                      versionFicha.current += 1;
                      setActualizado(alDia);
                      // El plan elegido puede ser uno creado después de abrir la ficha.
                      planes.recargar();
                    }}
                  />
                  <TarjetaCobroAutomatico
                    socio={socio}
                    puedeCancelar={puedeAnular}
                    alCancelar={(alDia) => {
                      versionFicha.current += 1;
                      setActualizado(alDia);
                    }}
                  />
                  <AsistenciaDelSocio socioId={id} visitasSemana={plan?.visitasSemana ?? null} />
                  {puedeRegistrar && (
                    <HistorialDePagos
                      datos={historial.datos}
                      error={historial.error}
                      cargando={historial.cargando}
                      reintentar={historial.recargar}
                      puedeAnular={puedeAnular}
                      puedePedirAnulacion={puedePedirAnulacion}
                      alAnular={setPorAnular}
                      refTitulo={tituloHistorial}
                    />
                  )}
                </div>

                <div className="flex min-w-0 flex-col gap-4">
                  {cobrable && esEscritorio && socio.membresia !== null && (
                    <PanelRegistrarPago
                      key={`${ronda}-${socio.membresia.id}-${socio.membresia.plan.id}-${socio.precioRenovacion ?? ''}`}
                      socioId={id}
                      membresia={socio.membresia}
                      conCobroAutomatico={tieneCobroAutomatico(socio)}
                      planes={planes}
                      enfocar={focoDelCobro(recienPagado, pideCobrar)}
                      alRegistrar={(respuesta) => {
                        setRecienPagado(true);
                        pagoRegistrado(respuesta);
                      }}
                      alFallar={() => {
                        void refrescarTrasError();
                      }}
                    />
                  )}
                  <TarjetaDatos socio={socio} />
                  {puedeRegistrar && <EnlaceDePago socioId={id} estado={enlacePago} />}
                  {puedeRegistrar && <InvitarCobroAutomatico socio={socio} />}
                  <CodigoDeAcceso socio={socio} />
                  <EliminarDatosSocio
                    socio={socio}
                    alEliminar={() => {
                      avisar('Datos eliminados.');
                      router.push('/socios');
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          <DialogoRegistrarPago
            abierto={registrando && puedeRegistrar && !esEscritorio}
            socio={socio}
            alCerrar={() => {
              setRegistrando(false);
            }}
            alRegistrar={(respuesta) => {
              setRegistrando(false);
              pagoRegistrado(respuesta);
            }}
            alFallar={() => {
              void refrescarTrasError();
            }}
          />
          <DialogoAnularPago
            pago={porAnular}
            modo={puedeAnular ? 'anular' : 'pedir'}
            alPedir={() => {
              setPorAnular(null);
              setFocosAlHistorial((n) => n + 1);
              avisar('Pedimos la aprobación al administrador. La ves en "Mis solicitudes".');
            }}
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
              setRecienPagado(false);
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
            alCerrar={cancelarDesactivar}
          >
            <p className="mb-6 text-text-strong">
              Dejará de aparecer en el listado de socios activos y no recibirá avisos. Sus datos y
              su historial se conservan, y puedes volver a activarlo cuando quieras.
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Boton variante="secundario" onClick={cancelarDesactivar}>
                Cancelar
              </Boton>
              <Boton variante="peligro" onClick={confirmarDesactivar}>
                Desactivar socio
              </Boton>
            </div>
          </Dialogo>
        </>
      )}
    </>
  );
}

/** Tras pagar, el foco va al título del cobro; al venir a cobrar, al monto. */
function focoDelCobro(recienPagado: boolean, pideCobrar: boolean): 'monto' | 'titulo' | null {
  if (recienPagado) return 'titulo';
  return pideCobrar ? 'monto' : null;
}

export default function DetalleSocio() {
  return (
    <Suspense fallback={<Esqueleto filas={4} />}>
      <FichaSocio />
    </Suspense>
  );
}
