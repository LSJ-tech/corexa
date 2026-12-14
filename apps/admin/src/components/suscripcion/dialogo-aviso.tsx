'use client';

import {
  esquemaAvisoDelGimnasio,
  esquemaEnviarAvisoPago,
  formatearPesos,
  hoyEnChile,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { leerPesos } from '@/components/plataforma/formato';
import { Boton } from '@/components/ui/boton';
import { Entrada, Selector } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';

const MESES = [1, 2, 3, 6, 12];
const respuesta = z.object({ aviso: esquemaAvisoDelGimnasio });

interface ProximoPago {
  monto: number;
  cubreHasta: string;
}

function Formulario({
  precioMensual,
  proximoPago,
  alCerrar,
  alEnviar,
}: Readonly<{
  precioMensual: number;
  proximoPago: ProximoPago | null;
  alCerrar: () => void;
  alEnviar: () => void;
}>) {
  const hoy = hoyEnChile();
  const [meses, setMeses] = useState('1');
  const [monto, setMonto] = useState('');
  const [fecha, setFecha] = useState<string>(hoy);
  const [referencia, setReferencia] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  // El primer mes es lo que corresponde pagar hasta el día de cobro; los demás son completos.
  const sugerido = (proximoPago?.monto ?? precioMensual) + (Number(meses) - 1) * precioMensual;

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const pesos = monto.trim() === '' ? sugerido : leerPesos(monto);
    if (pesos === null) {
      setErrores({ monto: 'Ingresa el monto en pesos, por ejemplo 30000.' });
      return;
    }
    const resultado = validar(esquemaEnviarAvisoPago, {
      fechaPago: fecha,
      monto: pesos,
      meses: Number(meses),
      referencia,
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setEnviando(true);
    try {
      await pedir('/v1/suscripcion/avisos', {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: respuesta,
      });
      alEnviar();
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <p className="text-text-strong">
        Cuéntanos de la transferencia que hiciste. La revisamos y confirmamos tu pago; hasta
        entonces tu mensualidad no cambia.
      </p>
      <AlertaFormulario mensaje={general} />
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
      <Selector
        etiqueta="Meses que cubre"
        value={meses}
        {...(errores.meses === undefined ? {} : { error: errores.meses })}
        onChange={(e) => {
          setMeses(e.target.value);
        }}
      >
        {MESES.map((n) => (
          <option key={n} value={n}>
            {n} {n === 1 ? 'mes' : 'meses'}
          </option>
        ))}
      </Selector>
      <Entrada
        etiqueta="Monto transferido"
        inputMode="numeric"
        value={monto}
        placeholder={String(sugerido)}
        ayuda={`Si lo dejas vacío usamos ${formatearPesos(sugerido)}.`}
        {...(errores.monto === undefined ? {} : { error: errores.monto })}
        onChange={(e) => {
          setMonto(e.target.value);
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
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar} disabled={enviando}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={enviando}>
          Enviar aviso
        </Boton>
      </div>
    </form>
  );
}

/** El administrador avisa que ya transfirió; el pago se registra cuando COREXA lo confirma. */
export function DialogoAviso({
  abierto,
  precioMensual,
  proximoPago,
  alCerrar,
  alEnviar,
}: Readonly<{
  abierto: boolean;
  precioMensual: number;
  proximoPago: ProximoPago | null;
  alCerrar: () => void;
  alEnviar: () => void;
}>) {
  return (
    <Dialogo abierto={abierto} titulo="Ya transferí" alCerrar={alCerrar}>
      {abierto && (
        <Formulario
          precioMensual={precioMensual}
          proximoPago={proximoPago}
          alCerrar={alCerrar}
          alEnviar={alEnviar}
        />
      )}
    </Dialogo>
  );
}
