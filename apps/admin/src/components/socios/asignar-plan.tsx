'use client';

import {
  esquemaAsignarPlan,
  esquemaPlan,
  esquemaSocioDetalle,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  parsearFechaISO,
  previsionDeAsignacion,
  type FechaISO,
  type SocioDetalle,
  textoDuracion,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { Boton } from '@/components/ui/boton';
import { Entrada, Selector } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario, ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

const planesActivos = z.object({ planes: z.array(esquemaPlan) });
const respuesta = z.object({ socio: esquemaSocioDetalle });

interface Props {
  socioId: string;
  alAsignar: (socio: SocioDetalle) => void;
}

/** Con qué vencimiento quedará, antes de guardar. Con `precio` null no se anticipa el monto. */
export function Prevision({
  vencimiento,
  periodos,
  precio,
}: Readonly<{ vencimiento: FechaISO; periodos: number; precio: number | null }>) {
  const meses = periodos > 1 ? ` (${periodos} meses)` : '';
  const deuda = precio === null ? '' : ` y deberá ${formatearPesos(periodos * precio)}`;
  return (
    <div className="cifras flex flex-col gap-1 text-sm" aria-live="polite">
      <p className="text-text-strong">{`Vence el ${formatearFecha(vencimiento)}.`}</p>
      {periodos > 0 && (
        <p className="font-semibold text-estado-vencido">{`Quedará vencido${deuda}${meses}.`}</p>
      )}
    </div>
  );
}

function Formulario({ socioId, alAsignar, alCerrar }: Readonly<Props & { alCerrar: () => void }>) {
  const [planId, setPlanId] = useState('');
  const [inicio, setInicio] = useState<string>(hoyEnChile());
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/planes', { esquema: planesActivos }),
    'planes-asignar',
  );

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaAsignarPlan, { planId, inicio });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      const { socio } = await pedir(`/v1/socios/${socioId}/membresia`, {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: respuesta,
      });
      alAsignar(socio);
      alCerrar();
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
      setGuardando(false);
    }
  }

  const plan = datos?.planes.find((p) => p.id === planId);
  const desde = parsearFechaISO(inicio);

  if (cargando) return <Esqueleto filas={2} />;
  if (error !== null) return <ErrorCarga mensaje={error.message} reintentar={recargar} />;

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <Selector
        etiqueta="Plan"
        value={planId}
        error={errores.planId}
        onChange={(e) => {
          setPlanId(e.target.value);
        }}
      >
        <option value="">Elige un plan</option>
        {datos?.planes
          .filter((p) => p.activo)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.nombre} · {formatearPesos(p.precio)} · {textoDuracion(p)}
            </option>
          ))}
      </Selector>
      <Entrada
        etiqueta="Inicio del periodo pagado"
        ayuda="Ese periodo ya cuenta como pagado: no registres otro pago para él."
        type="date"
        value={inicio}
        error={errores.inicio}
        onChange={(e) => {
          setInicio(e.target.value);
        }}
      />
      {plan !== undefined && desde !== null && (
        <Prevision
          {...previsionDeAsignacion({ inicio: desde, hoy: hoyEnChile(), plan })}
          precio={plan.precio}
        />
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          Guardar plan
        </Boton>
      </div>
    </form>
  );
}

/** Para un socio que no tiene plan vigente. */
export function AsignarPlan({ socioId, alAsignar }: Readonly<Props>) {
  const [abierto, setAbierto] = useState(false);
  return (
    <div className="mt-3">
      <Boton
        onClick={() => {
          setAbierto(true);
        }}
      >
        Asignar plan
      </Boton>
      <Dialogo
        abierto={abierto}
        titulo="Asignar plan"
        alCerrar={() => {
          setAbierto(false);
        }}
      >
        {abierto && (
          <Formulario
            socioId={socioId}
            alAsignar={alAsignar}
            alCerrar={() => {
              setAbierto(false);
            }}
          />
        )}
      </Dialogo>
    </div>
  );
}
