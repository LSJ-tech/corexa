'use client';

import {
  calcularNuevoVencimiento,
  CODIGOS_ERROR,
  DIAS_MAXIMOS_PAGO_ATRASADO,
  esquemaPago,
  esquemaPlan,
  esquemaRegistrarPago,
  esquemaSocioDetalle,
  etiquetaDeuda,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  type MedioPago,
  MEDIOS_PAGO,
  parsearFechaISO,
  parsearPesos,
  sumarDias,
  validarFechaPago,
  type FechaISO,
  type SocioDetalle,
  diaDe,
} from '@corexa/shared';
import { useEffect, useId, useRef, useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { TEXTO_MEDIO } from '@/components/pagos/historial-pagos';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Entrada, Selector } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario, ErrorCarga } from '@/components/ui/estados';
import { ErrorApi, pedir, resultadoIncierto } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';
import { useHoy } from '@/lib/usar-hoy';

/** Respuesta de registrar y de anular un pago. */
export const respuestaPago = z.object({ pago: esquemaPago, socio: esquemaSocioDetalle });
export type RespuestaPago = z.infer<typeof respuestaPago>;

type Membresia = NonNullable<SocioDetalle['membresia']>;

const pedirPlanes = () =>
  pedir('/v1/planes', { esquema: z.object({ planes: z.array(esquemaPlan) }) });

/** La lista de planes, si quien muestra el formulario ya la tiene. */
export type ConsultaPlanes = ReturnType<
  typeof useConsulta<Awaited<ReturnType<typeof pedirPlanes>> | null>
>;

/** En la ficha el formulario está fijo: no hay ventana que cerrar. */
function avisoIncierto(enVentana: boolean): string {
  const accion = enVentana ? 'Cierra esta ventana y revisa' : 'Revisa';
  return `No pudimos confirmar si el pago quedó registrado. ${accion} el historial de pagos antes de reintentar.`;
}

/** Los meses que se pueden pagar: los que debe, o uno si está al día. */
function opcionesDeMeses(adeudados: number): number[] {
  return Array.from({ length: Math.max(1, adeudados) }, (_, i) => i + 1);
}

function etiquetaDeMeses(meses: number, adeudados: number): string {
  if (meses === adeudados) return `${meses} meses (todo lo atrasado)`;
  return `${meses} ${meses === 1 ? 'mes' : 'meses'}`;
}

function esConflicto(error: unknown): error is ErrorApi {
  return error instanceof ErrorApi && error.codigo === CODIGOS_ERROR.CONFLICTO;
}

/** La API solo registra si el plan y el nuevo vencimiento son los que se mostraron. */
function loMostrado(planId: string, nuevo: FechaISO | null) {
  return { planEsperadoId: planId, ...(nuevo === null ? {} : { vencimientoEsperado: nuevo }) };
}

/** Ya hay un pago con esa fecha: solo se registra si la persona lo pide expresamente. */
function AvisoPagoRepetido({
  mensaje,
  enviando,
  alConfirmar,
}: Readonly<{ mensaje: string; enviando: boolean; alConfirmar: () => void }>) {
  const referencia = useRef<HTMLDivElement>(null);
  // El foco va al aviso, no al botón: un Enter de más no debe confirmar.
  useEffect(() => {
    referencia.current?.focus();
  }, []);
  return (
    <div
      ref={referencia}
      tabIndex={-1}
      role="alert"
      className="flex flex-col items-start gap-2 rounded-control bg-estado-por-vencer-fondo p-3 text-sm text-estado-por-vencer"
    >
      <p className="font-bold">Posible pago repetido</p>
      <p className="font-medium">{mensaje}</p>
      <Boton variante="secundario" cargando={enviando} onClick={alConfirmar}>
        Registrar de todos modos
      </Boton>
    </div>
  );
}

/** Los medios de pago como botones: se elige de un toque y queda a la vista. */
export function ElegirMedio({
  valor,
  error,
  alElegir,
}: Readonly<{ valor: string; error: string | undefined; alElegir: (medio: MedioPago) => void }>) {
  const nombre = useId();
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium text-text-titulo">Medio de pago</legend>
      <div className="grid grid-cols-2 gap-2">
        {MEDIOS_PAGO.map((opcion) => (
          <label
            key={opcion}
            className={`flex min-h-11 cursor-pointer items-center justify-center rounded-control border-2 px-2 text-sm has-focus-visible:outline-2 has-focus-visible:outline-brand-primary ${
              opcion === valor
                ? 'border-brand-primary bg-brand-tinte font-semibold text-brand-intenso'
                : 'border-borde bg-white text-text-strong'
            }`}
          >
            <input
              type="radio"
              name={nombre}
              value={opcion}
              checked={opcion === valor}
              onChange={() => {
                alElegir(opcion);
              }}
              className="sr-only"
            />
            {TEXTO_MEDIO[opcion]}
          </label>
        ))}
      </div>
      {error !== undefined && <p className="mt-1 text-sm font-medium text-error">{error}</p>}
    </fieldset>
  );
}

/** Registrar un pago a mano no frena el cargo automático: el próximo igual se hará. */
function AvisoCobroAutomatico() {
  return (
    <p
      role="status"
      className="rounded-control bg-estado-por-vencer-fondo px-3 py-2 text-sm font-medium text-estado-por-vencer"
    >
      Este socio tiene cobro automático; si pagas aquí, el próximo cargo igual se hará.
    </p>
  );
}

interface PropsFormularioPago {
  socioId: string;
  membresia: Membresia;
  /** El socio tiene un cobro automático activo o pausado. */
  conCobroAutomatico: boolean;
  enviando: boolean;
  alCambiarEnvio: (enviando: boolean) => void;
  alRegistrar: (respuesta: RespuestaPago) => void;
  alFallar: () => void;
  /** Sin él no hay botón "Cancelar": el formulario está fijo en la ficha. */
  alCancelar?: () => void;
  planesDeLaFicha?: ConsultaPlanes;
}

function FormularioPago({
  socioId,
  membresia,
  conCobroAutomatico,
  enviando,
  alCambiarEnvio,
  alRegistrar,
  alFallar,
  alCancelar,
  planesDeLaFicha,
}: Readonly<PropsFormularioPago>) {
  const { avisar } = useAvisos();
  const hoy = useHoy();
  // Un moroso paga todos sus meses atrasados a precio normal; los demás, su precio de siempre.
  const { deuda } = membresia;
  const [periodos, setPeriodos] = useState(Math.max(1, deuda.periodos));
  const [monto, setMonto] = useState(() =>
    formatearPesos(Math.max(1, deuda.periodos) * deuda.precioPorPeriodo),
  );
  const [medio, setMedio] = useState<string>(MEDIOS_PAGO[0]);
  // Mientras no se elija otra, la fecha del pago es hoy.
  const [fechaElegida, setFechaElegida] = useState<string | null>(null);
  const fechaPago = fechaElegida ?? hoy;
  const [referencia, setReferencia] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [avisoRepetido, setAvisoRepetido] = useState<string | null>(null);
  // La API no es idempotente: un doble envío confirmado registraría dos pagos.
  const enCurso = useRef(false);
  // Identifica estos datos ante la API: si el envío llega dos veces, hay un solo pago.
  const claveEnvio = useRef<string | null>(null);
  // Cuenta los cambios de datos, para no ofrecer confirmar algo distinto de lo enviado.
  const edicion = useRef(0);

  /** Cambiar un dato del pago anula la confirmación pendiente. */
  function cambiar(fijar: (valor: string) => void, valor: string) {
    edicion.current += 1;
    claveEnvio.current = null;
    setAvisoRepetido(null);
    fijar(valor);
  }

  // La duración del plan no viene en la ficha; la lista incluye también los planes inactivos.
  // Si la ficha ya la pidió, no se pide otra vez.
  const propios = useConsulta(
    () => (planesDeLaFicha === undefined ? pedirPlanes() : Promise.resolve(null)),
    'planes',
  );
  const planes = planesDeLaFicha ?? propios;
  const plan = planes.datos?.planes.find((p) => p.id === membresia.plan.id);
  const vencimiento = membresia.vencimiento as FechaISO;
  const diaPago = membresia.diaPago ?? diaDe(vencimiento);
  const fecha = parsearFechaISO(fechaPago);
  const nuevo =
    plan !== undefined &&
    fecha !== null &&
    validarFechaPago({ fechaPago: fecha, hoy, ultimoPago: null }) === null
      ? calcularNuevoVencimiento({ vencimiento, fechaPago: fecha, plan, diaPago, periodos })
      : null;
  const nuevoVencimiento = nuevo === null ? '—' : formatearFecha(nuevo);

  function mostrarRechazo(error_: unknown, edicionEnviada: number) {
    // No es un resultado incierto: la API avisa que no registró nada.
    if (error_ instanceof ErrorApi && error_.codigo === CODIGOS_ERROR.PAGO_REPETIDO) {
      setAvisoRepetido(edicion.current === edicionEnviada ? error_.message : null);
      return;
    }
    const { campos, general: mensaje } = erroresDeApi(error_);
    setAvisoRepetido(null);
    setErrores(campos);
    setGeneral(resultadoIncierto(error_) ? avisoIncierto(alCancelar !== undefined) : mensaje);
    // El panel fijo se vuelve a armar con los datos nuevos: el motivo va también en un aviso.
    if (alCancelar === undefined && esConflicto(error_)) avisar(error_.message);
  }

  async function registrar(confirmarPagoRepetido: boolean) {
    // Sin la duración no se ve el nuevo vencimiento: no se confirma a ciegas.
    if (enCurso.current || plan === undefined) return;
    setGeneral(null);
    claveEnvio.current ??= crypto.randomUUID();
    const resultado = validar(esquemaRegistrarPago, {
      monto: parsearPesos(monto) ?? Number.NaN,
      periodos,
      medio,
      fechaPago,
      referencia: referencia.trim() === '' ? null : referencia,
      confirmarPagoRepetido,
      claveEnvio: claveEnvio.current,
      ...loMostrado(plan.id, nuevo),
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    // La regla del último pago registrado la valida la API.
    const errorFecha = validarFechaPago({
      fechaPago: resultado.datos.fechaPago,
      hoy: hoyEnChile(),
      ultimoPago: null,
    });
    if (errorFecha !== null) {
      setErrores({ fechaPago: errorFecha });
      return;
    }
    setErrores({});
    enCurso.current = true;
    alCambiarEnvio(true);
    const edicionEnviada = edicion.current;
    try {
      const respuesta = await pedir(`/v1/socios/${socioId}/pagos`, {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: respuestaPago,
      });
      alCambiarEnvio(false);
      alRegistrar(respuesta);
    } catch (error_) {
      mostrarRechazo(error_, edicionEnviada);
      alFallar();
      enCurso.current = false;
      alCambiarEnvio(false);
    }
  }

  function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    void registrar(false);
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      {conCobroAutomatico && <AvisoCobroAutomatico />}
      {/* Arriba y con su propio botón: un doble clic en "Confirmar pago" no lo alcanza. */}
      {avisoRepetido !== null && (
        <AvisoPagoRepetido
          mensaje={avisoRepetido}
          enviando={enviando}
          alConfirmar={() => void registrar(true)}
        />
      )}
      {/* En la ficha estos datos ya están al lado. */}
      {alCancelar !== undefined && (
        <div className="rounded-control bg-surface p-3 text-sm text-text-strong">
          <p className="font-semibold text-text-titulo">{membresia.plan.nombre}</p>
          <p className="cifras">Vencimiento actual: {formatearFecha(vencimiento)}</p>
          <p className="cifras">
            {etiquetaDeuda(deuda.periodos)}: {formatearPesos(deuda.total)}
          </p>
        </div>
      )}
      <div className="flex flex-col gap-4">
        {deuda.periodos > 1 && (
          <Selector
            etiqueta="Meses que paga"
            value={periodos}
            error={errores.periodos}
            onChange={(e) => {
              const elegidos = Number(e.target.value);
              cambiar(() => {
                setPeriodos(elegidos);
                setMonto(formatearPesos(elegidos * deuda.precioPorPeriodo));
              }, '');
            }}
          >
            {opcionesDeMeses(deuda.periodos).map((meses) => (
              <option key={meses} value={meses}>
                {etiquetaDeMeses(meses, deuda.periodos)}
              </option>
            ))}
          </Selector>
        )}
        <Entrada
          etiqueta="Monto"
          inputMode="numeric"
          autoComplete="off"
          value={monto}
          error={errores.monto}
          onChange={(e) => {
            cambiar(setMonto, e.target.value);
          }}
        />
        <ElegirMedio
          valor={medio}
          error={errores.medio}
          alElegir={(opcion) => {
            cambiar(setMedio, opcion);
          }}
        />
        <Entrada
          etiqueta="Fecha del pago"
          type="date"
          min={sumarDias(hoy, -DIAS_MAXIMOS_PAGO_ATRASADO)}
          max={hoy}
          value={fechaPago}
          error={errores.fechaPago}
          onChange={(e) => {
            cambiar(setFechaElegida, e.target.value);
          }}
        />
        <Entrada
          etiqueta="Referencia (opcional)"
          autoComplete="off"
          maxLength={120}
          value={referencia}
          error={errores.referencia}
          onChange={(e) => {
            cambiar(setReferencia, e.target.value);
          }}
        />
      </div>
      {planes.error !== null && (
        <ErrorCarga mensaje={planes.error.message} reintentar={planes.recargar} />
      )}
      <p
        aria-live="polite"
        className="cifras rounded-control bg-solido-al-dia px-3 py-2.5 text-lg font-bold text-white"
      >
        Nuevo vencimiento: {planes.cargando ? 'calculando…' : nuevoVencimiento}
      </p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {alCancelar !== undefined && (
          <Boton variante="secundario" disabled={enviando} onClick={alCancelar}>
            Cancelar
          </Boton>
        )}
        <Boton
          anchoCompleto={alCancelar === undefined}
          type="submit"
          cargando={enviando && avisoRepetido === null}
          disabled={plan === undefined || avisoRepetido !== null}
        >
          Confirmar pago
        </Boton>
      </div>
    </form>
  );
}

/** El cobro fijo al costado de la ficha (computador). */
export function PanelRegistrarPago({
  socioId,
  membresia,
  conCobroAutomatico,
  planes,
  enfocar,
  alRegistrar,
  alFallar,
}: Readonly<{
  socioId: string;
  membresia: Membresia;
  conCobroAutomatico: boolean;
  planes: ConsultaPlanes;
  /** Dónde poner el foco al aparecer: el monto si se vino a cobrar, el título tras pagar. */
  enfocar: 'monto' | 'titulo' | null;
  alRegistrar: (respuesta: RespuestaPago) => void;
  alFallar: () => void;
}>) {
  const [enviando, setEnviando] = useState(false);
  const idTitulo = useId();
  const seccion = useRef<HTMLElement>(null);

  useEffect(() => {
    if (enfocar === null) return;
    const selector = enfocar === 'monto' ? 'input' : 'h2';
    seccion.current?.querySelector<HTMLElement>(selector)?.focus();
  }, [enfocar]);

  return (
    <section
      ref={seccion}
      aria-labelledby={idTitulo}
      className="rounded-tarjeta border-2 border-brand-primary bg-white p-4 sm:p-5"
    >
      <h2 id={idTitulo} tabIndex={-1} className="mb-3 text-lg font-bold">
        Registrar pago
      </h2>
      <FormularioPago
        socioId={socioId}
        membresia={membresia}
        conCobroAutomatico={conCobroAutomatico}
        enviando={enviando}
        alCambiarEnvio={setEnviando}
        alRegistrar={alRegistrar}
        alFallar={alFallar}
        planesDeLaFicha={planes}
      />
    </section>
  );
}

/** Tiene un cobro automático que sigue cobrando (activo o pausado). */
export function tieneCobroAutomatico(socio: SocioDetalle): boolean {
  const estado = socio.cobroAutomatico?.estado;
  return estado === 'activa' || estado === 'pausada';
}

interface PropsDialogoRegistrar {
  abierto: boolean;
  socio: SocioDetalle;
  alCerrar: () => void;
  alRegistrar: (respuesta: RespuestaPago) => void;
  /** El registro falló: la ficha y el historial pueden haber cambiado. */
  alFallar: () => void;
}

export function DialogoRegistrarPago({
  abierto,
  socio,
  alCerrar,
  alRegistrar,
  alFallar,
}: Readonly<PropsDialogoRegistrar>) {
  const [enviando, setEnviando] = useState(false);
  return (
    <Dialogo abierto={abierto} titulo="Registrar pago" alCerrar={alCerrar} bloqueado={enviando}>
      {socio.membresia === null ? (
        // Puede pasar al refrescar la ficha después de un error.
        <div className="flex flex-col gap-4">
          <p role="alert" className="text-text-strong">
            Este socio no tiene un plan vigente al que sumar el pago.
          </p>
          <Boton variante="secundario" className="self-end" onClick={alCerrar}>
            Cerrar
          </Boton>
        </div>
      ) : (
        <FormularioPago
          socioId={socio.id}
          membresia={socio.membresia}
          conCobroAutomatico={tieneCobroAutomatico(socio)}
          enviando={enviando}
          alCambiarEnvio={setEnviando}
          alRegistrar={alRegistrar}
          alFallar={alFallar}
          alCancelar={alCerrar}
        />
      )}
    </Dialogo>
  );
}
