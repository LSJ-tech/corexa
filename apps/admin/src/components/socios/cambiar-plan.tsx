'use client';

import {
  esquemaCambiarPlan,
  esquemaPlan,
  esquemaSocioDetalle,
  formatearPesos,
  hoyEnChile,
  mismaDuracion,
  parsearFechaISO,
  parsearPesos,
  previsionDeCambio,
  textoDuracion,
  tienePermiso,
  type FechaISO,
  type Plan,
  type SocioDetalle,
} from '@corexa/shared';
import { useId, useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { Prevision } from '@/components/socios/asignar-plan';
import { Boton } from '@/components/ui/boton';
import { Entrada, Selector } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario, ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, type ErroresCampos } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

const listaDePlanes = z.object({ planes: z.array(esquemaPlan) });
const respuesta = z.object({ socio: esquemaSocioDetalle });
type Membresia = NonNullable<SocioDetalle['membresia']>;

interface Props {
  socioId: string;
  membresia: Membresia;
  alCambiar: (socio: SocioDetalle) => void;
}

/** Cómo quedará con lo elegido, con la misma regla que aplica la API. */
function previsionDe(membresia: Membresia, actual: Plan, nuevo: Plan, inicio: FechaISO) {
  return previsionDeCambio({
    hoy: hoyEnChile(),
    congelada: membresia.estado === 'congelada',
    tienePagos: membresia.tienePagos,
    actual: {
      planId: actual.id,
      plan: actual,
      inicio: membresia.inicio as FechaISO,
      vencimiento: membresia.vencimiento as FechaISO,
      diaPago: membresia.diaPago ?? null,
    },
    nuevo: { planId: nuevo.id, plan: nuevo, inicio },
  });
}

type Eleccion = '' | 'mantener' | 'otro';

/** Si el plan nuevo dura distinto, el precio especial se confirma: nunca se borra solo. */
function ConfirmarPrecio({
  actual,
  duracion,
  eleccion,
  otro,
  error,
  alElegir,
  alEscribir,
}: Readonly<{
  actual: number;
  duracion: string;
  eleccion: Eleccion;
  otro: string;
  error: string | undefined;
  alElegir: (eleccion: Eleccion) => void;
  alEscribir: (monto: string) => void;
}>) {
  const nombre = useId();
  const opciones = [
    ['mantener', `Mantener ${formatearPesos(actual)} por ${duracion}`],
    ['otro', 'Otro monto'],
  ] as const;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-sm font-medium text-text-titulo">
        Precio especial para el plan nuevo
      </legend>
      {opciones.map(([valor, texto]) => (
        <label key={valor} className="flex min-h-11 items-center gap-2 text-sm text-text-strong">
          <input
            type="radio"
            name={nombre}
            checked={eleccion === valor}
            onChange={() => {
              alElegir(valor);
            }}
          />
          {texto}
        </label>
      ))}
      {eleccion === 'otro' && (
        <Entrada
          etiqueta={`Precio especial por ${duracion}`}
          inputMode="numeric"
          value={otro}
          onChange={(e) => {
            alEscribir(e.target.value);
          }}
        />
      )}
      {error !== undefined && <p className="text-sm font-medium text-error">{error}</p>}
    </fieldset>
  );
}

/** El monto que se confirmó, o null mientras falte elegirlo. */
function montoElegido(eleccion: Eleccion, actual: number, otro: string): number | null {
  if (eleccion === 'mantener') return actual;
  const monto = eleccion === 'otro' ? parsearPesos(otro) : null;
  return monto !== null && monto > 0 ? monto : null;
}

function Resultado({
  membresia,
  nuevo,
  prevision,
  seMantiene,
}: Readonly<{
  membresia: Membresia;
  nuevo: Plan;
  prevision: ReturnType<typeof previsionDeCambio>;
  seMantiene: boolean;
}>) {
  if (!prevision.ok) {
    return (
      <p className="text-sm font-semibold text-estado-vencido" aria-live="polite">
        {prevision.mensaje}
      </p>
    );
  }
  const cambiaDePlan = nuevo.id !== membresia.plan.id;
  const especial = membresia.precioEspecial;
  return (
    <div className="flex flex-col gap-1 text-sm">
      <Prevision
        vencimiento={prevision.vencimiento}
        periodos={prevision.periodos}
        // Con precio especial no se anticipa el monto: depende del atraso.
        precio={especial === null ? nuevo.precio : null}
      />
      {cambiaDePlan && membresia.tienePagos && (
        <p className="text-text-strong">El plan nuevo rige desde el próximo pago.</p>
      )}
      {cambiaDePlan && seMantiene && especial !== null && (
        <p className="text-text-strong">
          {`El precio especial se mantiene: ${formatearPesos(especial.monto)}.`}
        </p>
      )}
    </div>
  );
}

function Formulario({
  socioId,
  membresia,
  alCambiar,
  alCerrar,
}: Readonly<Props & { alCerrar: () => void }>) {
  const [planId, setPlanId] = useState(membresia.plan.id);
  const [inicio, setInicio] = useState(membresia.inicio);
  const [eleccion, setEleccion] = useState<Eleccion>('');
  const [otroMonto, setOtroMonto] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/planes', { esquema: listaDePlanes }),
    'planes-cambiar',
  );

  if (membresia.estado === 'congelada') {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text-strong">
          La membresía está congelada. Reactívala antes de continuar.
        </p>
        <div className="flex sm:justify-end">
          <Boton variante="secundario" onClick={alCerrar}>
            Cancelar
          </Boton>
        </div>
      </div>
    );
  }
  if (cargando) return <Esqueleto filas={2} />;
  if (error !== null) return <ErrorCarga mensaje={error.message} reintentar={recargar} />;

  const planes = datos?.planes ?? [];
  const actual = planes.find((p) => p.id === membresia.plan.id);
  const nuevo = planes.find((p) => p.id === planId);
  const desde = parsearFechaISO(inicio);
  const sinCambios = planId === membresia.plan.id && inicio === membresia.inicio;
  const prevision =
    sinCambios || actual === undefined || nuevo === undefined || desde === null
      ? null
      : previsionDe(membresia, actual, nuevo, desde);
  const especial = membresia.precioEspecial?.monto ?? null;
  const pideConfirmar =
    especial !== null &&
    actual !== undefined &&
    nuevo !== undefined &&
    !mismaDuracion(actual, nuevo);
  const confirmado = pideConfirmar ? montoElegido(eleccion, especial, otroMonto) : null;
  const listo = prevision?.ok === true && (!pideConfirmar || confirmado !== null);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!listo) return;
    const cuerpo = esquemaCambiarPlan.parse({
      planId,
      inicio,
      vencimientoEsperado: prevision.vencimiento,
      ...(confirmado === null ? {} : { precioEspecial: confirmado }),
    });
    setErrores({});
    setGeneral(null);
    setGuardando(true);
    try {
      const { socio } = await pedir(`/v1/socios/${socioId}/membresia`, {
        metodo: 'PUT',
        cuerpo,
        esquema: respuesta,
      });
      alCambiar(socio);
      alCerrar();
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
        error={errores.planId}
        onChange={(e) => {
          setPlanId(e.target.value);
          // Se confirma para cada plan.
          setEleccion('');
        }}
      >
        {planes
          .filter((p) => p.activo || p.id === membresia.plan.id)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.nombre} · {formatearPesos(p.precio)} · {textoDuracion(p)}
            </option>
          ))}
      </Selector>
      <Entrada
        etiqueta="Inicio del periodo pagado"
        type="date"
        value={inicio}
        error={errores.inicio}
        onChange={(e) => {
          setInicio(e.target.value);
        }}
      />
      {prevision !== null && nuevo !== undefined && (
        <Resultado
          membresia={membresia}
          nuevo={nuevo}
          prevision={prevision}
          seMantiene={!pideConfirmar}
        />
      )}
      {pideConfirmar && prevision?.ok === true && (
        <ConfirmarPrecio
          actual={especial}
          duracion={textoDuracion(nuevo)}
          eleccion={eleccion}
          otro={otroMonto}
          error={errores.precioEspecial}
          alElegir={setEleccion}
          alEscribir={setOtroMonto}
        />
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando} disabled={!listo}>
          Guardar cambio
        </Boton>
      </div>
    </form>
  );
}

/** Cambiar el plan o corregir el inicio de la membresía vigente: administrador y staff. */
export function CambiarPlan({ socioId, membresia, alCambiar }: Readonly<Props>) {
  const { usuario } = useSesion();
  const [abierto, setAbierto] = useState(false);
  if (usuario === null || !tienePermiso(usuario.rol, 'membresias.cambiar')) return null;
  const cerrar = () => {
    setAbierto(false);
  };
  return (
    <div className="mt-3">
      <Boton
        variante="secundario"
        onClick={() => {
          setAbierto(true);
        }}
      >
        Cambiar plan
      </Boton>
      <Dialogo abierto={abierto} titulo="Cambiar plan" alCerrar={cerrar}>
        {abierto && (
          <Formulario
            socioId={socioId}
            membresia={membresia}
            alCambiar={alCambiar}
            alCerrar={cerrar}
          />
        )}
      </Dialogo>
    </div>
  );
}
