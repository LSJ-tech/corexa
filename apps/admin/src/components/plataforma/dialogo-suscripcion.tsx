'use client';

import {
  esquemaAjustesPlataforma,
  esquemaCobrosAutomaticosVivos,
  esquemaDatosSuscripcion,
  esquemaSuscripcion,
  formatearPesos,
  hoyEnChile,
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
import { useConsulta } from '@/lib/usar-consulta';
import { leerPesos, textoCancelacion } from './formato';

interface Props {
  abierto: boolean;
  gimnasio: { id: string; nombre: string };
  actual: Suscripcion | null;
  planes: PlanComercial[];
  otrosGimnasios: { id: string; nombre: string }[];
  /** El gimnasio tiene su número conectado. */
  whatsappConectado: boolean;
  alCerrar: () => void;
  alGuardar: (suscripcion: Suscripcion) => void;
}

const respuesta = z.object({ suscripcion: esquemaSuscripcion });

/** La fecha de inicio que se envía: vacía no cambia nada, salvo que ya tuviera una y se quite. */
function datosDeInicio(inicio: string, actual: Suscripcion | null): { inicio?: string | null } {
  if (inicio !== '') return { inicio };
  return actual?.inicio === null || actual === null ? {} : { inicio: null };
}

/** El precio especial que se muestra: vacío si la suscripción paga lo mismo que cuesta el plan. */
function precioInicial(actual: Suscripcion | null): string {
  if (actual === null || actual.precioMensual === actual.plan.precioMensual) return '';
  return String(actual.precioMensual);
}

/** Los valores con que parte el formulario: los de la suscripción que se edita, o los de una nueva. */
function valoresIniciales(actual: Suscripcion | null, disponibles: PlanComercial[]) {
  return {
    planId: actual?.plan.id ?? disponibles[0]?.id ?? '',
    precio: precioInicial(actual),
    motivo: actual?.motivoPrecio ?? '',
    prueba: actual?.pruebaHasta ?? '',
    // Al asignar un plan, la fecha de inicio parte en hoy; al editar, en la que ya tiene.
    inicio: actual === null ? hoyEnChile() : (actual.inicio ?? ''),
    referido: actual?.referidoPor?.id ?? '',
    notas: actual?.notas ?? '',
  };
}

/** El día de cobro que se muestra: el escrito; si no, el de la suscripción o el de la plataforma. */
function diaDeCobro(
  escrito: string | null,
  actual: Suscripcion | null,
  diaPlataforma: number | undefined,
): string {
  if (escrito !== null) return escrito;
  const porDefecto = actual === null ? (diaPlataforma ?? null) : actual.diaCobro;
  return porDefecto === null ? '' : String(porDefecto);
}

/** Si el plan elegido no incluye la función: al guardarlo, el gimnasio deja de tenerla. */
function planSin(
  plan: PlanComercial | undefined,
  funcion: PlanComercial['funciones'][number],
): boolean {
  return plan !== undefined && !plan.funciones.includes(funcion);
}

function Formulario({
  gimnasio,
  actual,
  planes,
  otrosGimnasios,
  whatsappConectado,
  alCerrar,
  alGuardar,
}: Readonly<Omit<Props, 'abierto'>>) {
  const disponibles = planes.filter((plan) => plan.activo || plan.id === actual?.plan.id);
  const [iniciales] = useState(() => valoresIniciales(actual, disponibles));
  const [planId, setPlanId] = useState(iniciales.planId);
  const [precio, setPrecio] = useState(iniciales.precio);
  const [motivo, setMotivo] = useState(iniciales.motivo);
  const [prueba, setPrueba] = useState(iniciales.prueba);
  const [inicio, setInicio] = useState(iniciales.inicio);
  // Nulo mientras no se toca: entonces vale el de la plataforma (o el que ya tiene el gimnasio).
  const [diaEscrito, setDiaEscrito] = useState<string | null>(null);
  const [referido, setReferido] = useState(iniciales.referido);
  const [notas, setNotas] = useState(iniciales.notas);
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const ajustes = useConsulta(
    () => pedir('/v1/plataforma/ajustes', { esquema: esquemaAjustesPlataforma }),
    'plataforma-ajustes-suscripcion',
  );
  const diaPlataforma = ajustes.datos?.diaCobro;

  const plan = disponibles.find((p) => p.id === planId);

  // Guardar un plan sin cobro automático cancela el de todos los socios, sea cual sea el plan de
  // hoy: siempre se pregunta cuántos hay vivos y se avisa si el plan elegido no lo incluye.
  const pierdeCobroAutomatico = planSin(plan, 'cobro_automatico');
  const cobrosVivos = useConsulta(
    () =>
      pedir(`/v1/plataforma/gimnasios/${gimnasio.id}/cobros-automaticos`, {
        esquema: esquemaCobrosAutomaticosVivos,
      }),
    `plataforma-cobros-automaticos-${gimnasio.id}`,
  );
  const vivos = cobrosVivos.datos?.vivos ?? 0;
  const apagaWhatsapp = whatsappConectado && planSin(plan, 'whatsapp_automatico');
  const precioEscrito = precio.trim() !== '';
  const dia = diaDeCobro(diaEscrito, actual, diaPlataforma);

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
      // Vacío: al asignar es hoy; al editar no cambia (y se puede quitar si ya tenía una).
      ...datosDeInicio(inicio, actual),
      // Vacío: al asignar es el de la plataforma; al editar no cambia.
      ...(dia.trim() === '' ? {} : { diaCobro: Number(dia) }),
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
      {pierdeCobroAutomatico && (cobrosVivos.error !== null || vivos > 0) && (
        <output className="block rounded-control bg-estado-por-vencer-fondo px-3 py-2 text-sm font-medium text-estado-por-vencer">
          {cobrosVivos.error === null
            ? `${textoCancelacion(vivos)}: este plan no incluye el cobro automático y los socios tendrán que pagar a mano.`
            : 'Este plan no incluye el cobro automático: se cancelará el de los socios del gimnasio.'}
        </output>
      )}
      {apagaWhatsapp && (
        <output className="block rounded-control bg-estado-por-vencer-fondo px-3 py-2 text-sm font-medium text-estado-por-vencer">
          Este plan no incluye WhatsApp automático: el envío se apaga solo y la conexión no se
          borra.
        </output>
      )}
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
      <div className="grid grid-cols-2 gap-3">
        <Entrada
          etiqueta="Fecha de inicio"
          type="date"
          value={inicio}
          {...(errores.inicio === undefined ? {} : { error: errores.inicio })}
          onChange={(e) => {
            setInicio(e.target.value);
          }}
        />
        <Entrada
          etiqueta="Día de cobro"
          inputMode="numeric"
          value={dia}
          placeholder={diaPlataforma === undefined ? '' : String(diaPlataforma)}
          {...(errores.diaCobro === undefined ? {} : { error: errores.diaCobro })}
          onChange={(e) => {
            setDiaEscrito(e.target.value);
          }}
        />
        <p className="col-span-2 -mt-1 text-sm text-text-muted">
          Todos los meses paga este día. El primer pago cubre solo hasta ese día.
        </p>
      </div>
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
