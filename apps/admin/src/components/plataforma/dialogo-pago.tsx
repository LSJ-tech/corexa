'use client';

import {
  cobroDeSuscripcion,
  esquemaAjustesPlataforma,
  esquemaPagoSuscripcion,
  esquemaRegistrarPagoSuscripcion,
  esquemaSuscripcion,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  parsearFechaISO,
  type AvisoPagoPendiente,
  type PagoSuscripcion,
  type Suscripcion,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { Boton } from '@/components/ui/boton';
import { Entrada, Selector } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';
import { leerPesos, plural } from './formato';

interface Props {
  abierto: boolean;
  gimnasio: { id: string; nombre: string };
  suscripcion: Suscripcion;
  /** Si viene, el pago confirma este aviso de transferencia y parte con sus datos. */
  aviso?: AvisoPagoPendiente | null;
  alCerrar: () => void;
  alRegistrar: (pago: PagoSuscripcion) => void;
}

const MESES = [1, 2, 3, 6, 12];
const respuesta = z.object({ pago: esquemaPagoSuscripcion, suscripcion: esquemaSuscripcion });

function Formulario({
  gimnasio,
  suscripcion,
  aviso = null,
  alCerrar,
  alRegistrar,
}: Readonly<Omit<Props, 'abierto'>>) {
  const hoy = hoyEnChile();
  const [meses, setMeses] = useState(String(aviso?.meses ?? 1));
  const [monto, setMonto] = useState(aviso === null ? '' : String(aviso.monto));
  const [fecha, setFecha] = useState<string>(aviso?.fechaPago ?? hoy);
  const [referencia, setReferencia] = useState(aviso?.referencia ?? '');
  const [documento, setDocumento] = useState('');
  // Una clave por formulario: si se reenvía tras un corte, no se registra dos veces.
  const [claveEnvio] = useState(() => crypto.randomUUID());
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  // El día de cobro del gimnasio; si aún no lo tiene, el que fija la plataforma.
  const ajustes = useConsulta(
    () => pedir('/v1/plataforma/ajustes', { esquema: esquemaAjustesPlataforma }),
    'plataforma-ajustes-pago',
  );
  const diaCobro = suscripcion.diaCobro ?? ajustes.datos?.diaCobro ?? null;

  const cantidad = Number(meses);
  const fechaPago = parsearFechaISO(fecha);
  const previsto =
    fechaPago === null || diaCobro === null
      ? null
      : cobroDeSuscripcion({
          vigenteHasta: parsearFechaISO(suscripcion.vigenteHasta ?? ''),
          pruebaHasta: parsearFechaISO(suscripcion.pruebaHasta ?? ''),
          inicio: parsearFechaISO(suscripcion.inicio ?? ''),
          diaCobro,
          fechaPago,
          meses: cantidad,
          precio: suscripcion.precioMensual,
        });
  const montoSugerido = previsto?.monto ?? null;

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const pesos = leerPesos(monto);
    if (monto.trim() !== '' && pesos === null) {
      setErrores({ monto: 'Ingresa un monto en pesos, por ejemplo 30000.' });
      return;
    }
    const resultado = validar(esquemaRegistrarPagoSuscripcion, {
      meses: cantidad,
      monto: pesos,
      fechaPago: fecha,
      referencia,
      documento,
      claveEnvio,
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      const base = `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion`;
      const registrado = await pedir(
        aviso === null ? `${base}/pagos` : `${base}/avisos/${aviso.id}/confirmar`,
        {
          metodo: 'POST',
          cuerpo: resultado.datos,
          esquema: respuesta,
        },
      );
      alRegistrar(registrado.pago);
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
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
        etiqueta="Monto transferido (opcional)"
        inputMode="numeric"
        value={monto}
        placeholder={montoSugerido === null ? '' : String(montoSugerido)}
        ayuda={
          montoSugerido === null
            ? 'Vacío registra el monto que corresponde según el día de cobro.'
            : `Vacío registra ${formatearPesos(montoSugerido)}, el monto que corresponde según el día de cobro.`
        }
        {...(errores.monto === undefined ? {} : { error: errores.monto })}
        onChange={(e) => {
          setMonto(e.target.value);
        }}
      />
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
        {...(errores.referencia === undefined ? {} : { error: errores.referencia })}
        onChange={(e) => {
          setReferencia(e.target.value);
        }}
      />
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
      {previsto !== null && (
        <p
          aria-live="polite"
          className="rounded-control bg-brand-tinte px-3 py-2 text-sm text-text-titulo"
        >
          Con este pago quedará pagado hasta el{' '}
          <strong>{formatearFecha(previsto.vigenteHasta)}</strong>.{' '}
          {previsto.dias > 0 ? (
            <>
              Incluye {plural(previsto.dias, 'día', 'días')} hasta el día de cobro (el {diaCobro}),
              cobrados proporcionales. El monto que corresponde es{' '}
              <strong>{formatearPesos(previsto.monto)}</strong>.
            </>
          ) : (
            <>
              El monto que corresponde es <strong>{formatearPesos(previsto.monto)}</strong>.
            </>
          )}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar} disabled={guardando}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          {aviso === null ? 'Registrar pago' : 'Confirmar y registrar pago'}
        </Boton>
      </div>
    </form>
  );
}

/** Registra una transferencia que ya viste en tu banco. */
export function DialogoPago({ abierto, alCerrar, ...resto }: Readonly<Props>) {
  return (
    <Dialogo
      abierto={abierto}
      titulo={
        (resto.aviso ?? null) === null
          ? `Registrar pago de ${resto.gimnasio.nombre}`
          : `Confirmar el pago de ${resto.gimnasio.nombre}`
      }
      alCerrar={alCerrar}
    >
      {abierto && <Formulario alCerrar={alCerrar} {...resto} />}
    </Dialogo>
  );
}
