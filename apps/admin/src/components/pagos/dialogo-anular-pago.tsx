'use client';

import {
  esquemaAnularPago,
  formatearFecha,
  formatearPesos,
  type FechaISO,
  type Pago,
} from '@corexa/shared';
import { useRef, useState, type SubmitEvent } from 'react';
import {
  respuestaPago,
  resultadoIncierto,
  type RespuestaPago,
} from '@/components/pagos/dialogo-registrar-pago';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';

interface PropsFormularioAnulacion {
  pago: Pago;
  enviando: boolean;
  alCambiarEnvio: (enviando: boolean) => void;
  alAnular: (respuesta: RespuestaPago) => void;
  alFallar: () => void;
  alCancelar: () => void;
}

function FormularioAnulacion({
  pago,
  enviando,
  alCambiarEnvio,
  alAnular,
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
      const respuesta = await pedir(`/v1/pagos/${pago.id}/anular`, {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: respuestaPago,
      });
      alCambiarEnvio(false);
      alAnular(respuesta);
    } catch (causa) {
      const { campos, general: mensaje } = erroresDeApi(causa);
      setErrores(campos);
      setGeneral(
        resultadoIncierto(causa)
          ? 'No pudimos confirmar si el pago quedó anulado. Cierra esta ventana y revisa el historial de pagos antes de reintentar.'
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
      <p className="cifras text-text-strong">
        Pago del {formatearFecha(pago.fechaPago as FechaISO)} por {formatearPesos(pago.monto)}.
      </p>
      <p className="cifras rounded-control bg-estado-por-vencer-fondo px-3 py-2 text-sm font-semibold text-estado-por-vencer">
        El vencimiento volverá al {formatearFecha(pago.vencimientoAnterior as FechaISO)}
      </p>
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
        <Boton type="submit" variante="peligro" cargando={enviando}>
          Anular pago
        </Boton>
      </div>
    </form>
  );
}

interface PropsDialogoAnular {
  /** El pago a anular, o null si el diálogo está cerrado. */
  pago: Pago | null;
  alCerrar: () => void;
  alAnular: (respuesta: RespuestaPago) => void;
  /** La anulación falló: la ficha y el historial pueden haber cambiado. */
  alFallar: () => void;
}

export function DialogoAnularPago({
  pago,
  alCerrar,
  alAnular,
  alFallar,
}: Readonly<PropsDialogoAnular>) {
  const [enviando, setEnviando] = useState(false);
  return (
    <Dialogo
      abierto={pago !== null}
      titulo="¿Anular este pago?"
      alCerrar={alCerrar}
      bloqueado={enviando}
    >
      {pago !== null && (
        <FormularioAnulacion
          pago={pago}
          enviando={enviando}
          alCambiarEnvio={setEnviando}
          alAnular={alAnular}
          alFallar={alFallar}
          alCancelar={alCerrar}
        />
      )}
    </Dialogo>
  );
}
