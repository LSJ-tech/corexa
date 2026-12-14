'use client';

import { esquemaPedirPro, formatearPesos, hoyEnChile, type OfertaPro } from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { plural } from '@/components/plataforma/formato';
import { DatosTransferencia } from '@/components/suscripcion/datos-transferencia';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';

const respuesta = z.object({ solicitud: z.object({ id: z.string(), monto: z.number() }) });

/** "1 mes y 15 días", "3 meses" o "8 días". */
function describirTiempo(meses: number, dias: number): string {
  const partes: string[] = [];
  if (meses > 0) partes.push(plural(meses, 'mes', 'meses'));
  if (dias > 0) partes.push(plural(dias, 'día', 'días'));
  return partes.join(' y ');
}

function Explicacion({ oferta }: Readonly<{ oferta: OfertaPro }>) {
  const { cobro } = oferta;
  if (cobro.monto === 0) return <p className="text-text-strong">No tienes que pagar nada ahora.</p>;
  if (cobro.tipo === 'mensualidad') {
    return (
      <p className="text-text-strong">
        Tu mensualidad está vencida: transfiere {formatearPesos(cobro.monto)} y quedas en Pro.
      </p>
    );
  }
  const tiempo = describirTiempo(cobro.meses, cobro.dias);
  return (
    <p className="text-text-strong">
      Para activarlo, transfiere {formatearPesos(cobro.monto)}: la diferencia por lo que te queda
      pagado{tiempo === '' ? '' : ` (${tiempo})`}.
    </p>
  );
}

function Formulario({
  oferta,
  datosTransferencia,
  alCerrar,
  alEnviar,
}: Readonly<{
  oferta: OfertaPro;
  datosTransferencia: string | null;
  alCerrar: () => void;
  alEnviar: (monto: number) => void;
}>) {
  const hoy = hoyEnChile();
  const conPago = oferta.cobro.monto > 0;
  const [fecha, setFecha] = useState<string>(hoy);
  const [referencia, setReferencia] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaPedirPro, {
      fechaPago: conPago ? fecha : null,
      referencia: conPago ? referencia : '',
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGeneral(null);
    setEnviando(true);
    try {
      const { solicitud } = await pedir('/v1/suscripcion/solicitudes-plan', {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: respuesta,
      });
      alEnviar(solicitud.monto);
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-2">
        <Explicacion oferta={oferta} />
        <p className="text-sm text-text-muted">
          Desde tu siguiente mensualidad pagarás {formatearPesos(oferta.precioMensual)} al mes. La
          comisión de Mercado Pago por los pagos de tus socios va aparte.
        </p>
      </div>
      <AlertaFormulario mensaje={general} />
      {conPago && (
        <>
          <div>
            <DatosTransferencia datos={datosTransferencia} />
          </div>
          <Entrada
            etiqueta="Fecha de la transferencia"
            type="date"
            max={hoy}
            value={fecha}
            {...(errores.fechaPago === undefined ? {} : { error: errores.fechaPago })}
            onChange={(e) => {
              setFecha(e.target.value);
            }}
          />
          <Entrada
            etiqueta="Número de operación (opcional)"
            value={referencia}
            maxLength={120}
            ayuda="Lo encuentras en el comprobante de tu banco. Ayuda a encontrar tu pago más rápido."
            {...(errores.referencia === undefined ? {} : { error: errores.referencia })}
            onChange={(e) => {
              setReferencia(e.target.value);
            }}
          />
        </>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar} disabled={enviando}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={enviando}>
          Enviar solicitud
        </Boton>
      </div>
    </form>
  );
}

/** El administrador pide el plan Pro; el monto lo fija el servidor y COREXA lo confirma. */
export function DialogoPedirPro({
  abierto,
  oferta,
  datosTransferencia,
  alCerrar,
  alEnviar,
}: Readonly<{
  abierto: boolean;
  oferta: OfertaPro;
  datosTransferencia: string | null;
  alCerrar: () => void;
  /** Recibe el monto que el servidor dejó registrado en la solicitud. */
  alEnviar: (monto: number) => void;
}>) {
  return (
    <Dialogo abierto={abierto} titulo="Pedir el plan Pro" alCerrar={alCerrar}>
      {abierto && (
        <Formulario
          oferta={oferta}
          datosTransferencia={datosTransferencia}
          alCerrar={alCerrar}
          alEnviar={alEnviar}
        />
      )}
    </Dialogo>
  );
}
