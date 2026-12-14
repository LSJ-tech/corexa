'use client';

import {
  esquemaAnularPago,
  formatearFecha,
  formatearPesos,
  type FechaISO,
  type Pago,
} from '@corexa/shared';
import { useRef, useState, type SubmitEvent } from 'react';
import { respuestaPago, type RespuestaPago } from '@/components/pagos/dialogo-registrar-pago';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir, resultadoIncierto } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { MENSAJE_PEDIDO_INCIERTO, pedirAprobacion } from '@/lib/pedir-aprobacion';

/** "anular": lo hace quien puede; "pedir": el entrenador pide la aprobación del administrador. */
export type ModoAnulacion = 'anular' | 'pedir';

interface PropsFormularioAnulacion {
  pago: Pago;
  modo: ModoAnulacion;
  enviando: boolean;
  alCambiarEnvio: (enviando: boolean) => void;
  alAnular: (respuesta: RespuestaPago) => void;
  alPedir: () => void;
  alFallar: () => void;
  alCancelar: () => void;
}

/** Al anular directo, además de las solicitudes hay que mirar el historial de pagos. */
const textoIncierto = (modo: ModoAnulacion) =>
  modo === 'pedir'
    ? MENSAJE_PEDIDO_INCIERTO
    : 'No pudimos confirmar si quedó anulado. Cierra esta ventana y revisa el historial de pagos antes de reintentar.';

function FormularioAnulacion({
  pago,
  modo,
  enviando,
  alCambiarEnvio,
  alAnular,
  alPedir,
  alFallar,
  alCancelar,
}: Readonly<PropsFormularioAnulacion>) {
  const [motivo, setMotivo] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const enCurso = useRef(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enCurso.current) return;
    setGeneral(null);
    const resultado = validar(esquemaAnularPago, { motivo });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    enCurso.current = true;
    alCambiarEnvio(true);
    try {
      if (modo === 'pedir') {
        await pedirAprobacion({
          tipo: 'anular_pago',
          pagoId: pago.id,
          motivo: resultado.datos.motivo,
        });
        alCambiarEnvio(false);
        alPedir();
        return;
      }
      const respuesta = await pedir(`/v1/pagos/${pago.id}/anular`, {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: respuestaPago,
      });
      alCambiarEnvio(false);
      alAnular(respuesta);
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(resultadoIncierto(error_) ? textoIncierto(modo) : mensaje);
      alFallar();
      enCurso.current = false;
      alCambiarEnvio(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <p className="cifras text-text-strong">
        Pago del {formatearFecha(pago.fechaPago as FechaISO)} por {formatearPesos(pago.monto)}.
      </p>
      <p className="cifras rounded-control bg-estado-por-vencer-fondo px-3 py-2 text-sm font-semibold text-estado-por-vencer">
        {modo === 'pedir'
          ? 'Si se aprueba, el vencimiento volverá al '
          : 'El vencimiento volverá al '}
        {formatearFecha(pago.vencimientoAnterior as FechaISO)}
      </p>
      {pago.medio === 'link' && pago.registradoPor === null && (
        <p className="rounded-control bg-estado-por-vencer-fondo px-3 py-2 text-sm font-semibold text-estado-por-vencer">
          Anular este pago no devuelve la plata al socio. La devolución se hace en Mercado Pago.
        </p>
      )}
      <Entrada
        etiqueta="Motivo de la anulación"
        autoComplete="off"
        maxLength={300}
        value={motivo}
        error={errores.motivo}
        onChange={(e) => {
          setMotivo(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" disabled={enviando} onClick={alCancelar}>
          Cancelar
        </Boton>
        <Boton
          type="submit"
          variante={modo === 'pedir' ? 'primario' : 'peligro'}
          cargando={enviando}
        >
          {modo === 'pedir' ? 'Pedir aprobación' : 'Anular pago'}
        </Boton>
      </div>
    </form>
  );
}

interface PropsDialogoAnular {
  /** El pago a anular, o null si el diálogo está cerrado. */
  pago: Pago | null;
  modo?: ModoAnulacion;
  alCerrar: () => void;
  alAnular: (respuesta: RespuestaPago) => void;
  /** El pedido de anulación se envió: queda esperando al administrador. */
  alPedir?: () => void;
  /** La anulación falló: la ficha y el historial pueden haber cambiado. */
  alFallar: () => void;
}

export function DialogoAnularPago({
  pago,
  modo = 'anular',
  alCerrar,
  alAnular,
  alPedir = () => undefined,
  alFallar,
}: Readonly<PropsDialogoAnular>) {
  const [enviando, setEnviando] = useState(false);
  return (
    <Dialogo
      abierto={pago !== null}
      titulo={modo === 'pedir' ? '¿Pedir que se anule este pago?' : '¿Anular este pago?'}
      alCerrar={alCerrar}
      bloqueado={enviando}
    >
      {pago !== null && (
        <FormularioAnulacion
          pago={pago}
          modo={modo}
          enviando={enviando}
          alCambiarEnvio={setEnviando}
          alAnular={alAnular}
          alPedir={alPedir}
          alFallar={alFallar}
          alCancelar={alCerrar}
        />
      )}
    </Dialogo>
  );
}
