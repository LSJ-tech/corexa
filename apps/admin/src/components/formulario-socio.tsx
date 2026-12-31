'use client';

import {
  anteriorALaBaja,
  avisoDeRutLargo,
  calcularNuevoVencimiento,
  CODIGOS_ERROR,
  diaDe,
  diaPagoPara,
  esquemaCrearSocio,
  esquemaEditarSocio,
  formatearPesos,
  hoyEnChile,
  MEDIOS_PAGO,
  normalizarTelefono,
  parsearFechaISO,
  parsearPesos,
  periodosAdeudados,
  previsionDeAsignacion,
  type EnvioDatos,
  type Plan,
  type SocioDetalle,
  SEXOS,
  TEXTO_SEXO,
  textoDuracion,
  vencimientoInicial,
} from '@corexa/shared';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { Boton } from '@/components/ui/boton';
import { Casilla, Entrada, Selector } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { ElegirMedio } from '@/components/pagos/dialogo-registrar-pago';
import { Prevision } from '@/components/socios/asignar-plan';
import { ConfirmarOtraPersona } from '@/components/socios/confirmar-otra-persona';
import { AlertaFormulario } from '@/components/ui/estados';
import { ErrorApi } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';

interface DatosFormulario {
  rut: string;
  nombre: string;
  apellido: string;
  telefono: string;
  email: string;
  fechaNacimiento: string;
  sexo: string;
  fechaIngreso: string;
  aceptaWhatsapp: boolean;
  aceptaCorreo: boolean;
  activo: boolean;
  planId: string;
  inicio: string;
  /** Alta: si el socio paga ahora (se registra su primer pago) o ya venía con el periodo pagado. */
  pagaAhora: boolean;
  monto: string;
  medio: string;
  referencia: string;
  /** Alta: mandar la invitación al cobro automático (no es el consentimiento para cobrarle). */
  invitar: boolean;
}

interface PropsFormularioSocio {
  /** Sin socio: alta (con plan y fecha de inicio). Con socio: edición. */
  socio?: SocioDetalle;
  /** Alta: lo que envió la persona desde "Actualiza tus datos". */
  inicial?: Pick<
    EnvioDatos,
    | 'nombre'
    | 'apellido'
    | 'rut'
    | 'fechaNacimiento'
    | 'telefono'
    | 'email'
    | 'aceptaWhatsapp'
    | 'aceptaCorreo'
    | 'enviadoEn'
    | 'bajaDelNumero'
  >;
  planes?: Plan[];
  /** El gimnasio ofrece el cobro automático (función, cuenta conectada e interruptor encendidos). */
  ofreceCobroAutomatico?: boolean;
  alGuardar: (datos: unknown) => Promise<void>;
  alCancelar: () => void;
}

/** Con qué vencimiento quedará el socio nuevo, antes de guardar. */
function PrevisionDelAlta({
  plan,
  inicio,
  pagaAhora,
}: Readonly<{ plan: Plan | undefined; inicio: string; pagaAhora: boolean }>) {
  const desde = parsearFechaISO(inicio);
  if (plan === undefined || desde === null) return null;
  const hoy = hoyEnChile();
  if (!pagaAhora) {
    return (
      <Prevision {...previsionDeAsignacion({ inicio: desde, hoy, plan })} precio={plan.precio} />
    );
  }
  // Parte sin periodo pagado y el primer pago lo cubre, como cualquier otro pago.
  const diaPago = diaPagoPara(plan, diaDe(desde), desde);
  const vencimiento = calcularNuevoVencimiento({
    vencimiento: desde,
    fechaPago: hoy,
    plan,
    diaPago,
    periodos: 1,
  });
  const periodos = periodosAdeudados({ vencimiento, hoy, plan, diaPago });
  return <Prevision vencimiento={vencimiento} periodos={periodos} precio={plan.precio} />;
}

/** El vencimiento con que quedará el socio nuevo, según pague ahora o ya venga con el periodo pagado. */
function vencimientoDelAlta(plan: Plan, inicio: string, pagaAhora: boolean): string | null {
  const desde = parsearFechaISO(inicio);
  if (desde === null) return null;
  if (!pagaAhora) return vencimientoInicial(desde, plan);
  return calcularNuevoVencimiento({
    vencimiento: desde,
    fechaPago: hoyEnChile(),
    plan,
    diaPago: diaPagoPara(plan, diaDe(desde), desde),
    periodos: 1,
  });
}

/** ¿Se ofrece la casilla? Con un plan por meses y un vencimiento desde mañana (ahí empieza el cobro). */
function seOfreceLaInvitacion(plan: Plan | undefined, inicio: string, pagaAhora: boolean): boolean {
  if (plan === undefined || !plan.duracionMeses) return false;
  const vence = vencimientoDelAlta(plan, inicio, pagaAhora);
  return vence !== null && vence > hoyEnChile();
}

/**
 * La casilla de invitar al cobro automático. Solo se ofrece con un plan por meses y un vencimiento
 * desde mañana (el cobro de Mercado Pago empieza ese día). Se puede marcar si el socio tiene correo
 * y acepta correo; si no, se ve deshabilitada con el motivo. No es el consentimiento del socio: ese
 * lo da él en Mercado Pago.
 */
function InvitarAlCobroAutomatico({
  plan,
  inicio,
  pagaAhora,
  conCorreo,
  marcada,
  alCambiar,
}: Readonly<{
  plan: Plan | undefined;
  inicio: string;
  pagaAhora: boolean;
  conCorreo: boolean;
  marcada: boolean;
  alCambiar: (marcada: boolean) => void;
}>) {
  if (!seOfreceLaInvitacion(plan, inicio, pagaAhora)) return null;
  return (
    <Casilla
      etiqueta="Enviar invitación al cobro automático"
      descripcion={
        conCorreo
          ? 'Le mandamos por correo un enlace para que active el pago automático. No lo activa por él: el socio lo autoriza en Mercado Pago.'
          : 'Para enviarla, el socio necesita un correo y aceptar avisos por correo.'
      }
      checked={marcada && conCorreo}
      disabled={!conCorreo}
      onChange={(e) => {
        alCambiar(e.target.checked);
      }}
    />
  );
}

/** Alta desde un envío: ese celular respondió BAJA después de enviarlo. */
function bajaTrasEnviar(inicial: PropsFormularioSocio['inicial']): boolean {
  return inicial !== undefined && anteriorALaBaja(inicial.enviadoEn, inicial.bajaDelNumero);
}

interface Baja {
  permiso: 'aceptaWhatsapp' | 'aceptaCorreo';
  confirmacion: 'confirmarPermisoWhatsapp' | 'confirmarPermisoCorreo';
  guardarSin: string;
}

/** Los rechazos de la API cuando lo guardado volvería a activar un permiso que el socio dio de baja. */
const BAJAS: ReadonlyMap<string, Baja> = new Map([
  [
    CODIGOS_ERROR.SOCIO_PIDIO_BAJA,
    {
      permiso: 'aceptaWhatsapp',
      confirmacion: 'confirmarPermisoWhatsapp',
      guardarSin: 'Guardar sin WhatsApp',
    },
  ],
  [
    CODIGOS_ERROR.SOCIO_PIDIO_BAJA_CORREO,
    {
      permiso: 'aceptaCorreo',
      confirmacion: 'confirmarPermisoCorreo',
      guardarSin: 'Guardar sin correo',
    },
  ],
]);

/** El socio pidió la baja y lo que se iba a guardar la deshacía. */
interface PidioBaja {
  baja: Baja;
  mensaje: string;
  datos: object;
}

/** Nada se guardó: recepción elige si guarda sin ese permiso o si el socio pidió volver. */
function ConfirmarTrasBaja({
  pendiente,
  alCerrar,
  alElegir,
}: Readonly<{
  pendiente: PidioBaja | null;
  alCerrar: () => void;
  alElegir: (conPermiso: boolean) => void;
}>) {
  return (
    <Dialogo abierto={pendiente !== null} titulo="El socio pidió la baja" alCerrar={alCerrar}>
      <p className="mb-6 text-text-strong">{pendiente?.mensaje}</p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton
          variante="secundario"
          onClick={() => {
            alElegir(true);
          }}
        >
          Sí, me lo pidió
        </Boton>
        <Boton
          onClick={() => {
            alElegir(false);
          }}
        >
          {pendiente?.baja.guardarSin}
        </Boton>
      </div>
    </Dialogo>
  );
}

/** Formulario de alta y edición de socio. Valida con los mismos esquemas que la API. */
export function FormularioSocio({
  socio,
  inicial,
  planes = [],
  ofreceCobroAutomatico = false,
  alGuardar,
  alCancelar,
}: Readonly<PropsFormularioSocio>) {
  const esAlta = socio === undefined;
  // Meta exige que el socio sepa quién le va a escribir.
  const gimnasio = useSesion().usuario?.gimnasio?.nombre ?? 'el gimnasio';
  // Un socio importado sin RUT lo completa con su propio botón, no por aquí.
  const conRut = socio?.rutPendiente !== true;
  const planesActivos = planes.filter((p) => p.activo);
  const persona = socio ?? inicial;
  const [datos, setDatos] = useState<DatosFormulario>({
    rut: persona?.rut ?? '',
    nombre: persona?.nombre ?? '',
    apellido: persona?.apellido ?? '',
    telefono: persona?.telefono ?? '',
    email: persona?.email ?? '',
    fechaNacimiento: persona?.fechaNacimiento ?? '',
    sexo: socio?.sexo ?? '',
    // En el alta parte con hoy; al editar, lo que tenga.
    fechaIngreso: socio === undefined ? hoyEnChile() : (socio.fechaIngreso ?? ''),
    // Tras una BAJA la casilla parte sin marcar, también si después se cambia el número.
    aceptaWhatsapp: !bajaTrasEnviar(inicial) && (persona?.aceptaWhatsapp ?? false),
    aceptaCorreo: persona?.aceptaCorreo ?? false,
    activo: socio?.activo ?? true,
    planId: planesActivos[0]?.id ?? '',
    inicio: hoyEnChile(),
    pagaAhora: true,
    monto: formatearPesos(planesActivos[0]?.precio ?? 0),
    medio: MEDIOS_PAGO[0],
    referencia: '',
    invitar: false,
  });
  // Mientras no toque el monto, sigue el precio del plan elegido.
  const [montoEditado, setMontoEditado] = useState(false);
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [pidioBaja, setPidioBaja] = useState<PidioBaja | null>(null);
  /** Alta: la API encontró a alguien parecido y espera la confirmación. */
  const [parecido, setParecido] = useState<{ mensaje: string; datos: object } | null>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const devolverFoco = useRef(false);

  // Al volver de la ventana, el foco regresa al botón, que estaba deshabilitado al abrirse.
  useEffect(() => {
    if (parecido !== null || !devolverFoco.current) return;
    devolverFoco.current = false;
    formulario.current?.querySelector<HTMLElement>('[type="submit"]')?.focus();
  }, [parecido]);

  const cambiar = <K extends keyof DatosFormulario>(campo: K, valor: DatosFormulario[K]) => {
    setDatos((actuales) => ({ ...actuales, [campo]: valor }));
  };

  const elegirPlan = (planId: string) => {
    const precio = planesActivos.find((p) => p.id === planId)?.precio;
    setDatos((actuales) => ({
      ...actuales,
      planId,
      ...(montoEditado || precio === undefined ? {} : { monto: formatearPesos(precio) }),
    }));
  };

  // Mientras siga el número del envío, su WhatsApp no se puede activar aquí.
  const sinWhatsapp =
    bajaTrasEnviar(inicial) && normalizarTelefono(datos.telefono) === inicial?.telefono;
  const aceptaWhatsapp = datos.aceptaWhatsapp && !sinWhatsapp;

  // Quitar un permiso dado, dejando el correo en la ficha, anota la baja.
  const anotaBajaDeCorreo =
    socio?.aceptaCorreo === true && !datos.aceptaCorreo && datos.email.trim() !== '';
  const planElegido = planesActivos.find((p) => p.id === datos.planId);
  const puedeEscribirle = datos.aceptaCorreo && datos.email.trim() !== '';
  // Si la casilla se esconde (otro plan, otro inicio), lo que quedó marcado no se manda.
  const invitaA =
    datos.invitar &&
    puedeEscribirle &&
    seOfreceLaInvitacion(planElegido, datos.inicio, datos.pagaAhora);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setGeneral(null);
    const base = {
      ...(conRut ? { rut: datos.rut } : {}),
      nombre: datos.nombre,
      apellido: datos.apellido,
      // Un socio importado puede no tener teléfono: al editar, en blanco es "sin teléfono".
      telefono: !esAlta && datos.telefono.trim() === '' ? null : datos.telefono,
      email: datos.email.trim() === '' ? null : datos.email,
      fechaNacimiento: datos.fechaNacimiento === '' ? null : datos.fechaNacimiento,
      sexo: datos.sexo === '' ? null : datos.sexo,
      fechaIngreso: datos.fechaIngreso === '' ? null : datos.fechaIngreso,
      aceptaWhatsapp,
      aceptaCorreo: datos.aceptaCorreo,
    };
    const resultado = esAlta
      ? validar(esquemaCrearSocio, {
          ...base,
          // La API decide si corresponde; la casilla solo existe si la pantalla lo ofrece.
          ...(ofreceCobroAutomatico && invitaA ? { invitarCobroAutomatico: true } : {}),
          membresia: {
            planId: datos.planId,
            inicio: datos.inicio,
            ...(datos.pagaAhora
              ? {
                  primerPago: {
                    monto: parsearPesos(datos.monto) ?? Number.NaN,
                    medio: datos.medio,
                    referencia: datos.referencia,
                  },
                }
              : {}),
          },
        })
      : validar(esquemaEditarSocio, { ...base, activo: datos.activo });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    await guardar(resultado.datos);
  }

  async function guardar(enviados: object) {
    setGeneral(null);
    setGuardando(true);
    try {
      await alGuardar(enviados);
      // Al editar, la pantalla puede seguir (se canceló una confirmación). En el alta se está
      // yendo a la ficha: el botón no se libera, para no crear al socio dos veces.
      if (socio !== undefined) setGuardando(false);
    } catch (error_) {
      setGuardando(false);
      const baja = error_ instanceof ErrorApi ? BAJAS.get(error_.codigo) : undefined;
      if (error_ instanceof ErrorApi && baja !== undefined) {
        // `enviados` ya trae la respuesta a una baja anterior: se conserva.
        setPidioBaja({ baja, mensaje: error_.message, datos: enviados });
        return;
      }
      if (error_ instanceof ErrorApi && error_.codigo === CODIGOS_ERROR.SOCIO_PARECIDO) {
        setParecido({ mensaje: error_.message, datos: enviados });
        return;
      }
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
    }
  }

  function resolverBaja(conPermiso: boolean) {
    if (pidioBaja === null) return;
    const { permiso, confirmacion } = pidioBaja.baja;
    setPidioBaja(null);
    if (!conPermiso) cambiar(permiso, false);
    const eleccion = conPermiso ? { [confirmacion]: true } : { [permiso]: false };
    void guardar({ ...pidioBaja.datos, ...eleccion });
  }

  function confirmarOtraPersona() {
    if (parecido === null) return;
    setParecido(null);
    void guardar({ ...parecido.datos, confirmaNuevo: true });
  }

  return (
    <form
      ref={formulario}
      onSubmit={(e) => void enviar(e)}
      className="flex flex-col gap-4"
      noValidate
    >
      <AlertaFormulario mensaje={general} />
      <div className="grid gap-4 sm:grid-cols-2">
        {conRut && (
          <Entrada
            etiqueta="RUT"
            placeholder="12.345.678-5"
            value={datos.rut}
            error={errores.rut}
            ayuda={avisoDeRutLargo(datos.rut)}
            onChange={(e) => {
              cambiar('rut', e.target.value);
            }}
          />
        )}
        <Entrada
          etiqueta="Teléfono"
          type="tel"
          inputMode="tel"
          placeholder="+56 9 1234 5678"
          value={datos.telefono}
          error={errores.telefono}
          onChange={(e) => {
            cambiar('telefono', e.target.value);
          }}
        />
        <Entrada
          etiqueta="Nombre"
          autoComplete="off"
          value={datos.nombre}
          error={errores.nombre}
          onChange={(e) => {
            cambiar('nombre', e.target.value);
          }}
        />
        <Entrada
          etiqueta="Apellido"
          autoComplete="off"
          value={datos.apellido}
          error={errores.apellido}
          onChange={(e) => {
            cambiar('apellido', e.target.value);
          }}
        />
        <Entrada
          etiqueta="Correo (opcional)"
          type="email"
          inputMode="email"
          value={datos.email}
          error={errores.email}
          onChange={(e) => {
            cambiar('email', e.target.value);
          }}
        />
        <Entrada
          etiqueta="Fecha de nacimiento (opcional)"
          type="date"
          value={datos.fechaNacimiento}
          error={errores.fechaNacimiento}
          onChange={(e) => {
            cambiar('fechaNacimiento', e.target.value);
          }}
        />
        <Entrada
          etiqueta="Fecha de ingreso al gimnasio"
          type="date"
          max={hoyEnChile()}
          value={datos.fechaIngreso}
          error={errores.fechaIngreso}
          onChange={(e) => {
            cambiar('fechaIngreso', e.target.value);
          }}
        />
        <Selector
          etiqueta="Sexo (opcional)"
          value={datos.sexo}
          error={errores.sexo}
          onChange={(e) => {
            cambiar('sexo', e.target.value);
          }}
        >
          <option value="">Sin dato</option>
          {SEXOS.map((sexo) => (
            <option key={sexo} value={sexo}>
              {TEXTO_SEXO[sexo]}
            </option>
          ))}
        </Selector>
      </div>

      <fieldset className="flex flex-col gap-1 rounded-control border border-borde p-4">
        <legend className="px-1 text-sm font-semibold text-text-titulo">Avisos de cobranza</legend>
        <p className="mb-1 text-sm text-text-muted">
          Solo se envían avisos por los canales que el socio autoriza. Se guarda la fecha del
          consentimiento.
        </p>
        <Casilla
          etiqueta={`Acepta que ${gimnasio} le escriba por WhatsApp sobre su plan y sus pagos, y si deja de venir`}
          descripcion={
            sinWhatsapp
              ? 'Ese número respondió BAJA después de enviar estos datos. Si vuelve a aceptar, actívalo en su ficha.'
              : 'Requiere un número de celular.'
          }
          checked={aceptaWhatsapp}
          disabled={sinWhatsapp}
          error={errores.aceptaWhatsapp}
          onChange={(e) => {
            cambiar('aceptaWhatsapp', e.target.checked);
          }}
        />
        <Casilla
          etiqueta="Acepta avisos por correo"
          descripcion={
            anotaBajaDeCorreo
              ? 'Al guardar queda anotado que pidió no recibir correos.'
              : 'Requiere un correo.'
          }
          checked={datos.aceptaCorreo}
          error={errores.aceptaCorreo}
          onChange={(e) => {
            cambiar('aceptaCorreo', e.target.checked);
          }}
        />
      </fieldset>

      {esAlta ? (
        <fieldset className="grid gap-4 rounded-control border border-borde p-4 sm:grid-cols-2">
          <legend className="px-1 text-sm font-semibold text-text-titulo">Membresía inicial</legend>
          <Selector
            etiqueta="Plan"
            value={datos.planId}
            error={errores['membresia.planId']}
            onChange={(e) => {
              elegirPlan(e.target.value);
            }}
          >
            {planesActivos.length === 0 && <option value="">No hay planes activos</option>}
            {planesActivos.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.nombre} · {formatearPesos(plan.precio)} · {textoDuracion(plan)}
              </option>
            ))}
          </Selector>
          <Entrada
            etiqueta={datos.pagaAhora ? 'Fecha de inicio' : 'Inicio del periodo pagado'}
            type="date"
            value={datos.inicio}
            error={errores['membresia.inicio']}
            onChange={(e) => {
              cambiar('inicio', e.target.value);
            }}
          />
          <div className="sm:col-span-2">
            <Casilla
              etiqueta="El socio paga ahora"
              descripcion="Se registra su primer pago con la fecha de hoy. Desmárcala si ya venía con el periodo pagado: entonces no se anota ningún pago."
              checked={datos.pagaAhora}
              onChange={(e) => {
                cambiar('pagaAhora', e.target.checked);
              }}
            />
          </div>
          {datos.pagaAhora && (
            <>
              <Entrada
                etiqueta="Monto"
                inputMode="numeric"
                autoComplete="off"
                value={datos.monto}
                error={errores['membresia.primerPago.monto']}
                onChange={(e) => {
                  setMontoEditado(true);
                  cambiar('monto', e.target.value);
                }}
              />
              <Entrada
                etiqueta="Referencia (opcional)"
                autoComplete="off"
                value={datos.referencia}
                error={errores['membresia.primerPago.referencia']}
                onChange={(e) => {
                  cambiar('referencia', e.target.value);
                }}
              />
              <div className="sm:col-span-2">
                <ElegirMedio
                  valor={datos.medio}
                  error={errores['membresia.primerPago.medio']}
                  alElegir={(medio) => {
                    cambiar('medio', medio);
                  }}
                />
              </div>
            </>
          )}
          <div className="sm:col-span-2">
            <PrevisionDelAlta
              plan={planElegido}
              inicio={datos.inicio}
              pagaAhora={datos.pagaAhora}
            />
          </div>
          {ofreceCobroAutomatico && (
            <div className="sm:col-span-2">
              <InvitarAlCobroAutomatico
                plan={planElegido}
                inicio={datos.inicio}
                pagaAhora={datos.pagaAhora}
                conCorreo={puedeEscribirle}
                marcada={datos.invitar}
                alCambiar={(marcada) => {
                  cambiar('invitar', marcada);
                }}
              />
            </div>
          )}
        </fieldset>
      ) : (
        <Casilla
          etiqueta="Socio activo"
          descripcion="Un socio inactivo no aparece en el listado ni recibe avisos. Sus datos no se borran."
          checked={datos.activo}
          onChange={(e) => {
            cambiar('activo', e.target.checked);
          }}
        />
      )}

      <ConfirmarTrasBaja
        pendiente={pidioBaja}
        alCerrar={() => {
          setPidioBaja(null);
        }}
        alElegir={resolverBaja}
      />

      <ConfirmarOtraPersona
        mensaje={parecido?.mensaje ?? null}
        alVolver={() => {
          devolverFoco.current = true;
          setParecido(null);
        }}
        alConfirmar={confirmarOtraPersona}
      />

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCancelar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          {esAlta ? 'Registrar socio' : 'Guardar cambios'}
        </Boton>
      </div>
    </form>
  );
}
