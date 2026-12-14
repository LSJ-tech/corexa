'use client';

import { esquemaConfirmarSolicitudPlan, formatearPesos, type SolicitudPlan } from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { leerPesos } from './formato';

interface Props {
  abierto: boolean;
  gimnasio: { id: string; nombre: string };
  solicitud: SolicitudPlan;
  alCerrar: () => void;
  alConfirmar: () => void;
}

function Formulario({
  gimnasio,
  solicitud,
  alCerrar,
  alConfirmar,
}: Readonly<Omit<Props, 'abierto'>>) {
  const conMonto = solicitud.tipo !== 'sin_cobro';
  const [monto, setMonto] = useState(String(solicitud.monto));
  const [precio, setPrecio] = useState(String(solicitud.precioMensual));
  const [motivo, setMotivo] = useState('');
  const [documento, setDocumento] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  // Con un precio distinto al del plan hay que dejar por escrito por qué.
  const precioDistinto = leerPesos(precio) !== solicitud.precioMensual;

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaConfirmarSolicitudPlan, {
      monto: conMonto ? leerPesos(monto) : 0,
      precioMensual: leerPesos(precio),
      motivoPrecio: precioDistinto ? motivo : '',
      documento,
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGeneral(null);
    setGuardando(true);
    try {
      await pedir(
        `/v1/plataforma/gimnasios/${gimnasio.id}/solicitudes-plan/${solicitud.id}/confirmar`,
        { metodo: 'POST', cuerpo: resultado.datos },
      );
      alConfirmar();
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <p className="text-text-strong">
        {conMonto
          ? `Revisa tu banco: pidió ${formatearPesos(solicitud.monto)}. Al confirmar, ${gimnasio.nombre} pasa al plan ${solicitud.planNombre} y el pago queda registrado.`
          : `Este cambio no lleva pago. Al confirmar, ${gimnasio.nombre} pasa al plan ${solicitud.planNombre}.`}
      </p>
      <AlertaFormulario mensaje={general} />
      {conMonto && (
        <Entrada
          etiqueta="Monto recibido"
          inputMode="numeric"
          value={monto}
          ayuda="Puedes cambiarlo si transfirió otro monto. Con 0 no se registra ningún pago."
          {...(errores.monto === undefined ? {} : { error: errores.monto })}
          onChange={(e) => {
            setMonto(e.target.value);
          }}
        />
      )}
      <Entrada
        etiqueta="Precio mensual del gimnasio"
        inputMode="numeric"
        value={precio}
        ayuda={`El precio del plan es ${formatearPesos(solicitud.precioMensual)}. Rige desde su siguiente mensualidad.`}
        {...(errores.precioMensual === undefined ? {} : { error: errores.precioMensual })}
        onChange={(e) => {
          setPrecio(e.target.value);
        }}
      />
      {precioDistinto && (
        <Entrada
          etiqueta="Motivo del precio"
          value={motivo}
          maxLength={200}
          ayuda="Por ejemplo: gimnasio fundador, descuento por recomendación."
          {...(errores.motivoPrecio === undefined ? {} : { error: errores.motivoPrecio })}
          onChange={(e) => {
            setMotivo(e.target.value);
          }}
        />
      )}
      {conMonto && (
        <Entrada
          etiqueta="Boleta o factura (opcional)"
          value={documento}
          maxLength={60}
          ayuda="COREXA no emite documentos: anota aquí el número si lo emitiste."
          {...(errores.documento === undefined ? {} : { error: errores.documento })}
          onChange={(e) => {
            setDocumento(e.target.value);
          }}
        />
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar} disabled={guardando}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          Confirmar el plan Pro
        </Boton>
      </div>
    </form>
  );
}

/** El superadmin confirma el paso a Pro: puede ajustar el monto recibido y el precio mensual. */
export function DialogoConfirmarPro({ abierto, alCerrar, ...resto }: Readonly<Props>) {
  return (
    <Dialogo
      abierto={abierto}
      titulo={`Confirmar el plan Pro de ${resto.gimnasio.nombre}`}
      alCerrar={alCerrar}
    >
      {abierto && <Formulario alCerrar={alCerrar} {...resto} />}
    </Dialogo>
  );
}
