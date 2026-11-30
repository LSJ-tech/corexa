'use client';

import {
  calcularNuevoVencimiento,
  CODIGOS_ERROR,
  DIAS_MAXIMOS_PAGO_ATRASADO,
  esquemaPago,
  esquemaPlan,
  esquemaRegistrarPago,
  esquemaSocioDetalle,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  MEDIOS_PAGO,
  parsearFechaISO,
  parsearPesos,
  sumarDias,
  validarFechaPago,
  type FechaISO,
  type Plan,
  type SocioDetalle,
  diaDe,
} from '@corexa/shared';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { TEXTO_MEDIO } from '@/components/pagos/historial-pagos';
import { Boton } from '@/components/ui/boton';
import { Entrada, Selector } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario, ErrorCarga } from '@/components/ui/estados';
import { ErrorApi, pedir, resultadoIncierto } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

/** Respuesta de registrar y de anular un pago. */
export const respuestaPago = z.object({ pago: esquemaPago, socio: esquemaSocioDetalle });
export type RespuestaPago = z.infer<typeof respuestaPago>;

type Membresia = NonNullable<SocioDetalle['membresia']>;

/** En un plan por meses la API solo registra si coincide con la fecha mostrada. */
function fechaMostrada(plan: Plan, nuevo: FechaISO | null) {
  return plan.duracionMeses && nuevo !== null ? { vencimientoEsperado: nuevo } : {};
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

interface PropsFormularioPago {
  socioId: string;
  membresia: Membresia;
  enviando: boolean;
  alCambiarEnvio: (enviando: boolean) => void;
  alRegistrar: (respuesta: RespuestaPago) => void;
  alFallar: () => void;
  alCancelar: () => void;
}

function FormularioPago({
  socioId,
  membresia,
  enviando,
  alCambiarEnvio,
  alRegistrar,
  alFallar,
  alCancelar,
}: Readonly<PropsFormularioPago>) {
  const hoy = hoyEnChile();
  // Lo que paga este socio: su precio especial, o el del plan.
  const aCobrar = membresia.precioEspecial?.monto ?? membresia.plan.precio;
  const [monto, setMonto] = useState(() => formatearPesos(aCobrar));
  const [medio, setMedio] = useState<string>(MEDIOS_PAGO[0]);
  const [fechaPago, setFechaPago] = useState<string>(hoy);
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
  const planes = useConsulta(
    () => pedir('/v1/planes', { esquema: z.object({ planes: z.array(esquemaPlan) }) }),
    'planes',
  );
  const plan = planes.datos?.planes.find((p) => p.id === membresia.plan.id);
  const vencimiento = membresia.vencimiento as FechaISO;
  const diaPago = membresia.diaPago ?? diaDe(vencimiento);
  const fecha = parsearFechaISO(fechaPago);
  const nuevo =
    plan !== undefined &&
    fecha !== null &&
    validarFechaPago({ fechaPago: fecha, hoy, ultimoPago: null }) === null
      ? calcularNuevoVencimiento({ vencimiento, fechaPago: fecha, plan, diaPago })
      : null;
  const nuevoVencimiento = nuevo === null ? '—' : formatearFecha(nuevo);

  async function registrar(confirmarPagoRepetido: boolean) {
    // Sin la duración no se ve el nuevo vencimiento: no se confirma a ciegas.
    if (enCurso.current || plan === undefined) return;
    setGeneral(null);
    claveEnvio.current ??= crypto.randomUUID();
    const resultado = validar(esquemaRegistrarPago, {
      monto: parsearPesos(monto) ?? Number.NaN,
      medio,
      fechaPago,
      referencia: referencia.trim() === '' ? null : referencia,
      confirmarPagoRepetido,
      claveEnvio: claveEnvio.current,
      ...fechaMostrada(plan, nuevo),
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
      // No es un resultado incierto: la API avisa que no registró nada.
      if (error_ instanceof ErrorApi && error_.codigo === CODIGOS_ERROR.PAGO_REPETIDO) {
        setAvisoRepetido(edicion.current === edicionEnviada ? error_.message : null);
      } else {
        const { campos, general: mensaje } = erroresDeApi(error_);
        setAvisoRepetido(null);
        setErrores(campos);
        setGeneral(
          resultadoIncierto(error_)
            ? 'No pudimos confirmar si el pago quedó registrado. Cierra esta ventana y revisa el historial de pagos antes de reintentar.'
            : mensaje,
        );
      }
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
      {/* Arriba y con su propio botón: un doble clic en "Confirmar pago" no lo alcanza. */}
      {avisoRepetido !== null && (
        <AvisoPagoRepetido
          mensaje={avisoRepetido}
          enviando={enviando}
          alConfirmar={() => void registrar(true)}
        />
      )}
      <div className="rounded-control bg-surface p-3 text-sm text-text-strong">
        <p className="font-semibold text-text-titulo">{membresia.plan.nombre}</p>
        <p className="cifras">Vencimiento actual: {formatearFecha(vencimiento)}</p>
        <p className="cifras">Renovación pendiente: {formatearPesos(aCobrar)}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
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
        <Selector
          etiqueta="Medio de pago"
          value={medio}
          error={errores.medio}
          onChange={(e) => {
            cambiar(setMedio, e.target.value);
          }}
        >
          {MEDIOS_PAGO.map((opcion) => (
            <option key={opcion} value={opcion}>
              {TEXTO_MEDIO[opcion]}
            </option>
          ))}
        </Selector>
        <Entrada
          etiqueta="Fecha del pago"
          type="date"
          min={sumarDias(hoy, -DIAS_MAXIMOS_PAGO_ATRASADO)}
          max={hoy}
          value={fechaPago}
          error={errores.fechaPago}
          onChange={(e) => {
            cambiar(setFechaPago, e.target.value);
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
      <p aria-live="polite" className="cifras font-semibold text-text-titulo">
        Nuevo vencimiento: {planes.cargando ? 'calculando…' : nuevoVencimiento}
      </p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" disabled={enviando} onClick={alCancelar}>
          Cancelar
        </Boton>
        <Boton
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
