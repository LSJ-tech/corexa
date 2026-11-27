'use client';

import {
  calcularNuevoVencimiento,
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
  type SocioDetalle,
} from '@corexa/shared';
import { useRef, useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { TEXTO_MEDIO } from '@/components/pagos/historial-pagos';
import { Boton } from '@/components/ui/boton';
import { Entrada, Selector } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario, ErrorCarga } from '@/components/ui/estados';
import { ErrorApi, pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

/** Respuesta de registrar y de anular un pago. */
export const respuestaPago = z.object({ pago: esquemaPago, socio: esquemaSocioDetalle });
export type RespuestaPago = z.infer<typeof respuestaPago>;

/**
 * La API pudo haber guardado el cambio aunque aquí se vea un error: sin conexión, error
 * del servidor o una respuesta que no se pudo leer.
 */
export function resultadoIncierto(causa: unknown): boolean {
  return !(causa instanceof ErrorApi) || causa.estado === 0 || causa.estado >= 500;
}

type Membresia = NonNullable<SocioDetalle['membresia']>;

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
  const [monto, setMonto] = useState(() => formatearPesos(membresia.plan.precio));
  const [medio, setMedio] = useState<string>(MEDIOS_PAGO[0]);
  const [fechaPago, setFechaPago] = useState<string>(hoy);
  const [referencia, setReferencia] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  // La API no es idempotente: un doble envío registraría dos pagos.
  const enCurso = useRef(false);

  // La duración del plan no viene en la ficha; la lista incluye también los planes inactivos.
  const planes = useConsulta(
    () => pedir('/v1/planes', { esquema: z.object({ planes: z.array(esquemaPlan) }) }),
    'planes',
  );
  const duracionDias = planes.datos?.planes.find((p) => p.id === membresia.plan.id)?.duracionDias;
  const vencimiento = membresia.vencimiento as FechaISO;
  const fecha = parsearFechaISO(fechaPago);
  const nuevoVencimiento =
    duracionDias !== undefined &&
    fecha !== null &&
    validarFechaPago({ fechaPago: fecha, hoy, ultimoPago: null }) === null
      ? formatearFecha(calcularNuevoVencimiento({ vencimiento, fechaPago: fecha, duracionDias }))
      : '—';

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    // Sin la duración no se ve el nuevo vencimiento: no se confirma a ciegas.
    if (enCurso.current || duracionDias === undefined) return;
    setGeneral(null);
    const resultado = validar(esquemaRegistrarPago, {
      monto: parsearPesos(monto) ?? Number.NaN,
      medio,
      fechaPago,
      referencia: referencia.trim() === '' ? null : referencia,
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
    try {
      const respuesta = await pedir(`/v1/socios/${socioId}/pagos`, {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: respuestaPago,
      });
      alCambiarEnvio(false);
      alRegistrar(respuesta);
    } catch (causa) {
      const { campos, general: mensaje } = erroresDeApi(causa);
      setErrores(campos);
      setGeneral(
        resultadoIncierto(causa)
          ? 'No pudimos confirmar si el pago quedó registrado. Cierra esta ventana y revisa el historial de pagos antes de reintentar.'
          : mensaje,
      );
      alFallar();
      enCurso.current = false;
      alCambiarEnvio(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <div className="rounded-control bg-surface p-3 text-sm text-text-strong">
        <p className="font-semibold text-text-titulo">{membresia.plan.nombre}</p>
        <p className="cifras">Vencimiento actual: {formatearFecha(vencimiento)}</p>
        <p className="cifras">Renovación pendiente: {formatearPesos(membresia.plan.precio)}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Entrada
          etiqueta="Monto"
          inputMode="numeric"
          autoComplete="off"
          value={monto}
          error={errores.monto}
          onChange={(e) => {
            setMonto(e.target.value);
          }}
        />
        <Selector
          etiqueta="Medio de pago"
          value={medio}
          error={errores.medio}
          onChange={(e) => {
            setMedio(e.target.value);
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
            setFechaPago(e.target.value);
          }}
        />
        <Entrada
          etiqueta="Referencia (opcional)"
          autoComplete="off"
          maxLength={120}
          value={referencia}
          error={errores.referencia}
          onChange={(e) => {
            setReferencia(e.target.value);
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
        <Boton type="submit" cargando={enviando} disabled={duracionDias === undefined}>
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
