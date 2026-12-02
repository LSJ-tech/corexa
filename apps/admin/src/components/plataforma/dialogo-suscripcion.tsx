'use client';

import {
  esquemaDatosSuscripcion,
  esquemaSuscripcion,
  formatearPesos,
  type PlanComercial,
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
import { leerPesos } from './formato';

interface Props {
  abierto: boolean;
  gimnasio: { id: string; nombre: string };
  actual: Suscripcion | null;
  planes: PlanComercial[];
  otrosGimnasios: { id: string; nombre: string }[];
  alCerrar: () => void;
  alGuardar: (suscripcion: Suscripcion) => void;
}

const respuesta = z.object({ suscripcion: esquemaSuscripcion });

function Formulario({
  gimnasio,
  actual,
  planes,
  otrosGimnasios,
  alCerrar,
  alGuardar,
}: Readonly<Omit<Props, 'abierto'>>) {
  const disponibles = planes.filter((plan) => plan.activo || plan.id === actual?.plan.id);
  const [planId, setPlanId] = useState(actual?.plan.id ?? disponibles[0]?.id ?? '');
  const [precio, setPrecio] = useState(
    actual !== null && actual.precioMensual !== actual.plan.precioMensual
      ? String(actual.precioMensual)
      : '',
  );
  const [motivo, setMotivo] = useState(actual?.motivoPrecio ?? '');
  const [prueba, setPrueba] = useState(actual?.pruebaHasta ?? '');
  const [referido, setReferido] = useState(actual?.referidoPor?.id ?? '');
  const [notas, setNotas] = useState(actual?.notas ?? '');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const plan = disponibles.find((p) => p.id === planId);
  const precioEscrito = precio.trim() !== '';

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const monto = leerPesos(precio);
    if (precioEscrito && monto === null) {
      setErrores({ precioMensual: 'Ingresa un monto en pesos, por ejemplo 25000.' });
      return;
    }
    const resultado = validar(esquemaDatosSuscripcion, {
      planId,
      precioMensual: monto,
      motivoPrecio: motivo,
      pruebaHasta: prueba === '' ? null : prueba,
      referidoPorId: referido === '' ? null : referido,
      notas,
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      const guardada = await pedir(`/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion`, {
        metodo: 'PUT',
        cuerpo: resultado.datos,
        esquema: respuesta,
      });
      alGuardar(guardada.suscripcion);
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
        etiqueta="Plan"
        value={planId}
        {...(errores.planId === undefined ? {} : { error: errores.planId })}
        onChange={(e) => {
          setPlanId(e.target.value);
        }}
      >
        {disponibles.length === 0 && <option value="">Primero crea un plan comercial</option>}
        {disponibles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.nombre} · {formatearPesos(p.precioMensual)} al mes{p.activo ? '' : ' (desactivado)'}
          </option>
        ))}
      </Selector>
      <Entrada
        etiqueta="Precio mensual de este gimnasio (opcional)"
        inputMode="numeric"
        value={precio}
        placeholder={plan === undefined ? '' : String(plan.precioMensual)}
        {...(errores.precioMensual === undefined ? {} : { error: errores.precioMensual })}
        ayuda={
          plan === undefined
            ? 'Vacío usa el precio del plan.'
            : `Vacío usa el precio del plan (${formatearPesos(plan.precioMensual)}).`
        }
        onChange={(e) => {
          setPrecio(e.target.value);
        }}
      />
      {precioEscrito && (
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
      <Entrada
        etiqueta="Prueba gratis hasta (opcional)"
        type="date"
        value={prueba}
        {...(errores.pruebaHasta === undefined ? {} : { error: errores.pruebaHasta })}
        onChange={(e) => {
          setPrueba(e.target.value);
        }}
      />
      <Selector
        etiqueta="Lo recomendó (opcional)"
        value={referido}
        {...(errores.referidoPorId === undefined ? {} : { error: errores.referidoPorId })}
        onChange={(e) => {
          setReferido(e.target.value);
        }}
      >
        <option value="">Nadie</option>
        {otrosGimnasios.map((g) => (
          <option key={g.id} value={g.id}>
            {g.nombre}
          </option>
        ))}
      </Selector>
      <Entrada
        etiqueta="Notas (opcional)"
        value={notas}
        maxLength={500}
        {...(errores.notas === undefined ? {} : { error: errores.notas })}
        onChange={(e) => {
          setNotas(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar} disabled={guardando}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando} disabled={disponibles.length === 0}>
          Guardar
        </Boton>
      </div>
    </form>
  );
}

/** Asigna o cambia el plan de un gimnasio, su precio, su prueba y quién lo recomendó. */
export function DialogoSuscripcion({ abierto, alCerrar, ...resto }: Readonly<Props>) {
  return (
    <Dialogo
      abierto={abierto}
      titulo={resto.actual === null ? 'Asignar plan' : 'Editar suscripción'}
      alCerrar={alCerrar}
    >
      {abierto && <Formulario alCerrar={alCerrar} {...resto} />}
    </Dialogo>
  );
}
