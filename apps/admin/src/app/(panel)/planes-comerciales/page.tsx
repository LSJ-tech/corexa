'use client';

import {
  esquemaCrearPlanComercial,
  esquemaEditarPlanComercial,
  esquemaPlanComercial,
  ETIQUETA_FUNCION,
  formatearPesos,
  funcionesAGuardar,
  type PlanComercial,
} from '@corexa/shared';
import { useEffect, useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { AvisosCorreo } from '@/components/plataforma/avisos-correo';
import { DatosProveedor, DatosTransferencia } from '@/components/plataforma/datos-transferencia';
import { leerPesos, plural } from '@/components/plataforma/formato';
import { PagosCorexa } from '@/components/plataforma/pagos-corexa';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Casilla, Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario, ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { CLASE_LISTA } from '@/components/ui/lista';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

const respuestaPlan = z.object({ plan: esquemaPlanComercial });

function FormularioPlan({
  plan,
  alGuardar,
  alCancelar,
}: Readonly<{
  /** Nulo al crear uno nuevo. */
  plan: PlanComercial | null;
  alGuardar: (plan: PlanComercial) => void;
  alCancelar: () => void;
}>) {
  const [nombre, setNombre] = useState(plan?.nombre ?? '');
  const [precio, setPrecio] = useState(plan === null ? '' : String(plan.precioMensual));
  const [tope, setTope] = useState(
    plan?.topeSocios === null || plan === null ? '' : String(plan.topeSocios),
  );
  const [activo, setActivo] = useState(plan?.activo ?? true);
  const [cobroEnLinea, setCobroEnLinea] = useState(
    plan?.funciones.includes('cobro_en_linea') ?? false,
  );
  // Lo que ya tiene el plan se conserva al guardar: editar el precio o el nombre no quita nada.
  const [cobroAutomatico, setCobroAutomatico] = useState(
    plan?.funciones.includes('cobro_automatico') ?? false,
  );
  const [whatsapp, setWhatsapp] = useState(
    plan?.funciones.includes('whatsapp_automatico') ?? false,
  );
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const monto = leerPesos(precio);
    const topeSocios = tope.trim() === '' ? null : leerPesos(tope);
    if (monto === null) {
      setErrores({ precioMensual: 'Ingresa el precio mensual en pesos, por ejemplo 30000.' });
      return;
    }
    if (tope.trim() !== '' && topeSocios === null) {
      setErrores({ topeSocios: 'Ingresa un número entero de socios, o déjalo vacío.' });
      return;
    }
    const entrada = {
      nombre,
      precioMensual: monto,
      topeSocios,
      funciones: funcionesAGuardar(plan?.funciones ?? [], {
        cobro_en_linea: cobroEnLinea,
        // El cobro automático necesita el cobro en línea.
        cobro_automatico: cobroEnLinea && cobroAutomatico,
        whatsapp_automatico: whatsapp,
      }),
    };
    const resultado =
      plan === null
        ? validar(esquemaCrearPlanComercial, entrada)
        : validar(esquemaEditarPlanComercial, { ...entrada, activo });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      const guardado = await pedir(
        plan === null ? '/v1/plataforma/planes' : `/v1/plataforma/planes/${plan.id}`,
        {
          metodo: plan === null ? 'POST' : 'PATCH',
          cuerpo: resultado.datos,
          esquema: respuestaPlan,
        },
      );
      alGuardar(guardado.plan);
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
        etiqueta="Nombre del plan"
        value={nombre}
        maxLength={60}
        {...(errores.nombre === undefined ? {} : { error: errores.nombre })}
        onChange={(e) => {
          setNombre(e.target.value);
        }}
      />
      <Entrada
        etiqueta="Precio mensual"
        inputMode="numeric"
        value={precio}
        {...(errores.precioMensual === undefined ? {} : { error: errores.precioMensual })}
        onChange={(e) => {
          setPrecio(e.target.value);
        }}
      />
      <Entrada
        etiqueta="Tope de socios (opcional)"
        inputMode="numeric"
        value={tope}
        ayuda="Solo informa: si un gimnasio lo pasa, lo verás en sus alertas, pero no se le bloquea nada."
        {...(errores.topeSocios === undefined ? {} : { error: errores.topeSocios })}
        onChange={(e) => {
          setTope(e.target.value);
        }}
      />
      <Casilla
        etiqueta={`${ETIQUETA_FUNCION.cobro_en_linea} (plan Pro)`}
        descripcion="Los gimnasios con este plan podrán cobrar las mensualidades de sus socios con Mercado Pago. Sin esta casilla, el plan es Básico."
        checked={cobroEnLinea}
        onChange={(e) => {
          setCobroEnLinea(e.target.checked);
          // Sin cobro en línea no hay cobro automático: se desmarca.
          if (!e.target.checked) setCobroAutomatico(false);
        }}
      />
      <Casilla
        etiqueta={`${ETIQUETA_FUNCION.cobro_automatico} (plan Pro)`}
        descripcion={
          cobroEnLinea
            ? 'Los socios de los gimnasios con este plan podrán pagar solos cada periodo con tarjeta. Si lo quitas y hay cobros activos, no se guardará hasta cambiar de plan a esos gimnasios.'
            : 'Necesita el cobro en línea: márcalo primero.'
        }
        checked={cobroAutomatico}
        disabled={!cobroEnLinea}
        onChange={(e) => {
          setCobroAutomatico(e.target.checked);
        }}
      />
      <Casilla
        etiqueta={`${ETIQUETA_FUNCION.whatsapp_automatico} (plan Pro)`}
        descripcion="Los gimnasios con este plan podrán reforzar sus avisos por correo con recordatorios por WhatsApp desde su propio número."
        checked={whatsapp}
        onChange={(e) => {
          setWhatsapp(e.target.checked);
        }}
      />
      {plan !== null && (
        <Casilla
          etiqueta="Plan disponible para asignar"
          descripcion="Si lo desactivas, los gimnasios que ya lo tienen lo conservan, pero no podrás asignarlo a otros."
          checked={activo}
          onChange={(e) => {
            setActivo(e.target.checked);
          }}
        />
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCancelar} disabled={guardando}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          Guardar
        </Boton>
      </div>
    </form>
  );
}

export default function PaginaPlanesComerciales() {
  const { avisar } = useAvisos();
  const [editando, setEditando] = useState<PlanComercial | 'nuevo' | null>(null);
  const { datos, error, cargando, recargar } = useConsulta(
    () =>
      pedir('/v1/plataforma/planes', {
        esquema: z.object({ planes: z.array(esquemaPlanComercial) }),
      }),
    'planes-comerciales',
  );

  useEffect(() => {
    document.title = 'Planes comerciales · Corexa Gym';
  }, []);

  return (
    <>
      <EncabezadoPagina
        titulo="Planes comerciales"
        descripcion="Los planes que le vendes a los gimnasios. Cada gimnasio puede tener un precio propio con un motivo."
        acciones={
          <Boton
            onClick={() => {
              setEditando('nuevo');
            }}
          >
            Nuevo plan
          </Boton>
        }
      />
      {cargando && <Esqueleto filas={3} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && datos.planes.length === 0 && (
        <EstadoVacio titulo="Todavía no tienes planes comerciales" />
      )}
      {datos !== null && !cargando && datos.planes.length > 0 && (
        <ul className={CLASE_LISTA}>
          {datos.planes.map((plan) => (
            <li
              key={plan.id}
              className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex flex-col">
                <span className="font-semibold text-text-titulo">
                  {plan.nombre}
                  {plan.funciones.length > 0 && (
                    <span className="ml-2 rounded-full bg-estado-neutro-fondo px-2.5 py-0.5 text-xs font-semibold text-estado-neutro">
                      Pro
                    </span>
                  )}
                  {!plan.activo && (
                    <span className="ml-2 text-sm font-medium text-text-muted">(desactivado)</span>
                  )}
                </span>
                <span className="cifras text-sm text-text-muted">
                  {formatearPesos(plan.precioMensual)} al mes ·{' '}
                  {plan.topeSocios === null
                    ? 'sin tope de socios'
                    : `hasta ${plural(plan.topeSocios, 'socio', 'socios')}`}{' '}
                  · {plural(plan.gimnasios, 'gimnasio', 'gimnasios')}
                </span>
              </div>
              <Boton
                variante="secundario"
                onClick={() => {
                  setEditando(plan);
                }}
              >
                <span>Editar</span>
                <span className="sr-only"> {plan.nombre}</span>
              </Boton>
            </li>
          ))}
        </ul>
      )}
      <PagosCorexa />
      <AvisosCorreo />
      <DatosTransferencia />
      <DatosProveedor />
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
            alCancelar={() => {
              setEditando(null);
            }}
            alGuardar={(plan) => {
              avisar(
                editando === 'nuevo' ? `${plan.nombre} se creó.` : `${plan.nombre} se actualizó.`,
              );
              setEditando(null);
              recargar();
            }}
          />
        )}
      </Dialogo>
    </>
  );
}
