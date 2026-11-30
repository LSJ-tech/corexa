'use client';

import {
  esquemaPlan,
  esquemaPlanEntrada,
  formatearPesos,
  parsearPesos,
  tienePermiso,
  type Plan,
  textoDuracion,
} from '@corexa/shared';
import { useEffect, useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Casilla, Entrada, Selector } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { AlertaFormulario, ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

const respuestaPlan = z.object({ plan: esquemaPlan });

function FormularioPlan({
  plan,
  alTerminar,
}: Readonly<{ plan: Plan | null; alTerminar: (guardado: boolean) => void }>) {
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
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setGeneral(null);
    const meses = enMeses ? Number(duracion) : null;
    const maximo = visitas.trim() === '' ? null : Number(visitas);
    const resultado = validar(esquemaPlanEntrada, {
      nombre,
      precio: parsearPesos(precio) ?? Number.NaN,
      // En un plan por meses los días solo informan a versiones anteriores del panel.
      duracionDias: Number(duracion) * (enMeses ? 30 : 1),
      // Van solo si hay algo que guardar o borrar: así una API anterior acepta el resto.
      ...(meses !== null || plan?.duracionMeses ? { duracionMeses: meses } : {}),
      ...(maximo !== null || plan?.visitasSemana ? { visitasSemana: maximo } : {}),
      activo,
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      await pedir(plan === null ? '/v1/planes' : `/v1/planes/${plan.id}`, {
        metodo: plan === null ? 'POST' : 'PUT',
        cuerpo: resultado.datos,
        esquema: respuestaPlan,
      });
      avisar(plan === null ? 'Plan creado.' : 'Plan actualizado.');
      alTerminar(true);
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
      <Casilla
        etiqueta="Plan activo"
        descripcion="Los planes inactivos no se ofrecen para nuevas membresías. Las existentes siguen igual."
        checked={activo}
        onChange={(e) => {
          setActivo(e.target.checked);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton
          variante="secundario"
          onClick={() => {
            alTerminar(false);
          }}
        >
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          Guardar
        </Boton>
      </div>
    </form>
  );
}

export default function PaginaPlanes() {
  const { usuario } = useSesion();
  const puedeGestionar = usuario !== null && tienePermiso(usuario.rol, 'planes.gestionar');
  const [editando, setEditando] = useState<Plan | 'nuevo' | null>(null);
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/planes', { esquema: z.object({ planes: z.array(esquemaPlan) }) }),
    'planes',
  );

  useEffect(() => {
    document.title = 'Planes · COREXA Gym';
  }, []);

  return (
    <>
      <EncabezadoPagina
        titulo="Planes"
        descripcion={
          puedeGestionar ? 'Precio y duración de cada plan.' : 'Planes del gimnasio (solo lectura).'
        }
        acciones={
          puedeGestionar && (
            <Boton
              onClick={() => {
                setEditando('nuevo');
              }}
            >
              Nuevo plan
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
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {datos.planes.map((plan) => (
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
              {puedeGestionar && (
                <Boton
                  variante="secundario"
                  onClick={() => {
                    setEditando(plan);
                  }}
                >
                  Editar
                </Boton>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialogo
        abierto={editando !== null}
        titulo={editando === 'nuevo' ? 'Nuevo plan' : 'Editar plan'}
        alCerrar={() => {
          setEditando(null);
        }}
      >
        {editando !== null && (
          <FormularioPlan
            plan={editando === 'nuevo' ? null : editando}
            alTerminar={(guardado) => {
              setEditando(null);
              if (guardado) recargar();
            }}
          />
        )}
      </Dialogo>
    </>
  );
}
