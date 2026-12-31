'use client';

import {
  esquemaAutorizacionIngreso,
  esquemaPlan,
  esquemaPlanEntrada,
  formatearPesos,
  parsearPesos,
  tienePermiso,
  type Plan,
  type DatosPlan,
  textoDuracion,
  puedePedir as rolPuedePedir,
} from '@corexa/shared';
import { useEffect, useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { DialogoEliminarPlan } from '@/components/planes/dialogo-eliminar-plan';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Casilla, Entrada, Selector } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { AlertaFormulario, ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { AVISO_PEDIDO, erroresDePedido, pedirAprobacion } from '@/lib/pedir-aprobacion';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

const respuestaPlan = z.object({ plan: esquemaPlan });
const esquemaMotivo = esquemaAutorizacionIngreso.shape.motivo;

/** "guardar": lo hace quien gestiona planes; "pedir": el entrenador pide la aprobación. */
type ModoPlan = 'guardar' | 'pedir';

/** La API nombra los errores del plan pedido como `plan.<campo>`; el formulario los muestra en `<campo>`. */
const camposDelPlan = (campos: ErroresCampos): ErroresCampos =>
  Object.fromEntries(
    Object.entries(campos).map(([campo, mensaje]) => [campo.replace(/^plan\./, ''), mensaje]),
  );

interface CamposDelFormulario {
  nombre: string;
  precio: string;
  enMeses: boolean;
  duracion: string;
  visitas: string;
  activo: boolean;
}

/** Lo escrito en el formulario, como lo espera la API. */
function entradaDelPlan(campos: CamposDelFormulario, plan: Plan | null) {
  const { nombre, precio, enMeses, duracion, visitas, activo } = campos;
  const meses = enMeses ? Number(duracion) : null;
  const maximo = visitas.trim() === '' ? null : Number(visitas);
  return {
    nombre,
    precio: parsearPesos(precio) ?? Number.NaN,
    // En un plan por meses los días solo informan a versiones anteriores del panel.
    duracionDias: Number(duracion) * (enMeses ? 30 : 1),
    // Van solo si hay algo que guardar o borrar: así una API anterior acepta el resto.
    ...(meses !== null || plan?.duracionMeses ? { duracionMeses: meses } : {}),
    ...(maximo !== null || plan?.visitasSemana ? { visitasSemana: maximo } : {}),
    // Pedir no cambia si el plan está activo: eso lo decide un administrador.
    activo,
  };
}

/** Valida el plan y, al pedir aprobación, también el motivo (nulo si se guarda directo). */
function revisarFormulario(
  entrada: unknown,
  modo: ModoPlan,
  motivo: string,
): { ok: true; datos: DatosPlan; motivo: string | null } | { ok: false; errores: ErroresCampos } {
  const plan = validar(esquemaPlanEntrada, entrada);
  const pedido = modo === 'pedir' ? validar(esquemaMotivo, motivo) : null;
  if (plan.ok && pedido === null) return { ok: true, datos: plan.datos, motivo: null };
  if (plan.ok && pedido?.ok) return { ok: true, datos: plan.datos, motivo: pedido.datos };
  const errores: ErroresCampos = plan.ok ? {} : { ...plan.errores };
  if (pedido?.ok === false) errores.motivo = pedido.errores[''] ?? '';
  return { ok: false, errores };
}

function pedidoDePlan(plan: Plan | null, datos: DatosPlan, motivo: string) {
  if (plan === null) return { tipo: 'crear_plan' as const, plan: datos, motivo };
  return { tipo: 'editar_plan' as const, planId: plan.id, plan: datos, motivo };
}

function FormularioPlan({
  plan,
  modo,
  alTerminar,
  alEliminar,
}: Readonly<{
  plan: Plan | null;
  modo: ModoPlan;
  alTerminar: (guardado: boolean) => void;
  alEliminar: (plan: Plan) => void;
}>) {
  const { avisar } = useAvisos();
  const [nombre, setNombre] = useState(plan?.nombre ?? '');
  const [precio, setPrecio] = useState(plan === null ? '' : String(plan.precio));
  // Un plan nuevo parte en meses: es lo habitual y vence el mismo día.
  const [enMeses, setEnMeses] = useState(plan === null || Boolean(plan.duracionMeses));
  const [duracion, setDuracion] = useState(
    plan === null ? '1' : String(plan.duracionMeses ?? plan.duracionDias),
  );
  const [visitas, setVisitas] = useState(String(plan?.visitasSemana ?? ''));
  const [activo, setActivo] = useState(plan?.activo ?? true);
  const [motivo, setMotivo] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setGeneral(null);
    const revisado = revisarFormulario(
      entradaDelPlan({ nombre, precio, enMeses, duracion, visitas, activo }, plan),
      modo,
      motivo,
    );
    if (!revisado.ok) {
      setErrores(revisado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      if (revisado.motivo !== null) {
        await pedirAprobacion(pedidoDePlan(plan, revisado.datos, revisado.motivo));
        avisar(AVISO_PEDIDO);
        alTerminar(false);
        return;
      }
      await pedir(plan === null ? '/v1/planes' : `/v1/planes/${plan.id}`, {
        metodo: plan === null ? 'POST' : 'PUT',
        cuerpo: revisado.datos,
        esquema: respuestaPlan,
      });
      avisar(plan === null ? 'Plan creado.' : 'Plan actualizado.');
      alTerminar(true);
    } catch (error_) {
      const { campos, general: mensaje } =
        modo === 'pedir' ? erroresDePedido(error_) : erroresDeApi(error_);
      setErrores(modo === 'pedir' ? camposDelPlan(campos) : campos);
      setGeneral(mensaje);
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <Entrada
        etiqueta="Nombre"
        value={nombre}
        error={errores.nombre}
        onChange={(e) => {
          setNombre(e.target.value);
        }}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Entrada
          etiqueta="Precio"
          inputMode="numeric"
          placeholder="$25.000"
          value={precio}
          error={errores.precio}
          onChange={(e) => {
            setPrecio(e.target.value);
          }}
        />
        <Selector
          etiqueta="Se mide en"
          value={enMeses ? 'meses' : 'dias'}
          onChange={(e) => {
            const meses = e.target.value === 'meses';
            setEnMeses(meses);
            setDuracion(meses ? '1' : '30');
          }}
        >
          <option value="meses">Meses</option>
          <option value="dias">Días</option>
        </Selector>
        <Entrada
          etiqueta={enMeses ? 'Duración (meses)' : 'Duración (días)'}
          ayuda={enMeses ? 'Vence el mismo día del mes.' : 'Suma esa cantidad de días.'}
          type="number"
          inputMode="numeric"
          min={1}
          value={duracion}
          error={errores.duracionMeses ?? errores.duracionDias}
          onChange={(e) => {
            setDuracion(e.target.value);
          }}
        />
        <Entrada
          etiqueta="Máximo de visitas por semana (opcional)"
          ayuda="Vacío: sin límite. Las de más se ven en Asistencia, Reportes."
          type="number"
          inputMode="numeric"
          min={1}
          max={7}
          value={visitas}
          error={errores.visitasSemana}
          onChange={(e) => {
            setVisitas(e.target.value);
          }}
        />
      </div>
      {modo === 'guardar' ? (
        <Casilla
          etiqueta="Plan activo"
          descripcion="Los planes inactivos no se ofrecen para nuevas membresías. Las existentes siguen igual."
          checked={activo}
          onChange={(e) => {
            setActivo(e.target.checked);
          }}
        />
      ) : (
        <Entrada
          etiqueta="Motivo"
          ayuda="Se lo mostramos al administrador junto con el pedido."
          autoComplete="off"
          maxLength={300}
          value={motivo}
          error={errores.motivo}
          onChange={(e) => {
            setMotivo(e.target.value);
          }}
        />
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {modo === 'guardar' && plan !== null && (
          <Boton
            variante="secundario"
            className="sm:mr-auto"
            onClick={() => {
              alEliminar(plan);
            }}
          >
            Eliminar plan
          </Boton>
        )}
        <Boton
          variante="secundario"
          onClick={() => {
            alTerminar(false);
          }}
        >
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          {modo === 'pedir' ? 'Pedir aprobación' : 'Guardar'}
        </Boton>
      </div>
    </form>
  );
}

function descripcionDePlanes(puedeGestionar: boolean, puedePedir: boolean): string {
  if (puedeGestionar) return 'Precio y duración de cada plan.';
  if (puedePedir) return 'Planes del gimnasio. Los cambios los aprueba un administrador.';
  return 'Planes del gimnasio (solo lectura).';
}

function tituloDelDialogo(pide: boolean, esNuevo: boolean): string {
  if (pide) return esNuevo ? 'Pedir plan nuevo' : 'Pedir cambio del plan';
  return esNuevo ? 'Nuevo plan' : 'Editar plan';
}

function ListaDePlanes({
  planes,
  puedeCambiar,
  puedePedir,
  alEditar,
}: Readonly<{
  planes: Plan[];
  puedeCambiar: boolean;
  puedePedir: boolean;
  alEditar: (plan: Plan) => void;
}>) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {planes.map((plan) => (
        <li
          key={plan.id}
          className="flex flex-col gap-3 rounded-tarjeta border border-borde bg-white p-4"
        >
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-lg font-bold">{plan.nombre}</h2>
            {!plan.activo && <EtiquetaEstado estado="inactivo" />}
          </div>
          <p className="cifras font-display text-2xl font-bold text-text-titulo">
            {formatearPesos(plan.precio)}
          </p>
          <p className="text-sm text-text-muted">
            {textoDuracion(plan)}
            {plan.visitasSemana ? `, máximo ${plan.visitasSemana} por semana` : ''} ·{' '}
            {plan.membresiasVigentes}{' '}
            {plan.membresiasVigentes === 1 ? 'membresía vigente' : 'membresías vigentes'}
          </p>
          {puedeCambiar && (
            <Boton
              variante="secundario"
              onClick={() => {
                alEditar(plan);
              }}
            >
              {puedePedir ? 'Pedir cambio' : 'Editar'}
            </Boton>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function PaginaPlanes() {
  const { usuario } = useSesion();
  const puedeGestionar = usuario !== null && tienePermiso(usuario.rol, 'planes.gestionar');
  const puedePedir = usuario !== null && rolPuedePedir(usuario.rol, 'editar_plan');
  const puedeCambiar = puedeGestionar || puedePedir;
  const [editando, setEditando] = useState<Plan | 'nuevo' | null>(null);
  const [eliminando, setEliminando] = useState<Plan | null>(null);
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/planes', { esquema: z.object({ planes: z.array(esquemaPlan) }) }),
    'planes',
  );

  useEffect(() => {
    document.title = 'Planes · Corexa Gym';
  }, []);

  return (
    <>
      <EncabezadoPagina
        titulo="Planes"
        descripcion={descripcionDePlanes(puedeGestionar, puedePedir)}
        acciones={
          puedeCambiar && (
            <Boton
              onClick={() => {
                setEditando('nuevo');
              }}
            >
              {puedePedir ? 'Pedir plan nuevo' : 'Nuevo plan'}
            </Boton>
          )
        }
      />
      {cargando && <Esqueleto filas={3} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && datos.planes.length === 0 && (
        <EstadoVacio
          titulo="Aún no hay planes"
          descripcion="Crea el primero para poder registrar socios."
        />
      )}
      {datos !== null && !cargando && datos.planes.length > 0 && (
        <>
          <ListaDePlanes
            planes={datos.planes.filter((plan) => plan.activo)}
            puedeCambiar={puedeCambiar}
            puedePedir={puedePedir}
            alEditar={setEditando}
          />
          {datos.planes.some((plan) => !plan.activo) && (
            <details className="mt-6">
              <summary className="cursor-pointer text-sm font-semibold text-text-titulo">
                Desactivados ({datos.planes.filter((plan) => !plan.activo).length})
              </summary>
              <div className="mt-3">
                <ListaDePlanes
                  planes={datos.planes.filter((plan) => !plan.activo)}
                  puedeCambiar={puedeCambiar}
                  puedePedir={puedePedir}
                  alEditar={setEditando}
                />
              </div>
            </details>
          )}
        </>
      )}
      <Dialogo
        abierto={editando !== null}
        titulo={tituloDelDialogo(puedePedir, editando === 'nuevo')}
        alCerrar={() => {
          setEditando(null);
        }}
      >
        {editando !== null && (
          <FormularioPlan
            plan={editando === 'nuevo' ? null : editando}
            modo={puedePedir ? 'pedir' : 'guardar'}
            alTerminar={(guardado) => {
              setEditando(null);
              if (guardado) recargar();
            }}
            alEliminar={(plan) => {
              setEditando(null);
              setEliminando(plan);
            }}
          />
        )}
      </Dialogo>
      <DialogoEliminarPlan
        plan={eliminando}
        alCerrar={() => {
          setEliminando(null);
        }}
        alEliminar={() => {
          setEliminando(null);
          recargar();
        }}
      />
    </>
  );
}
