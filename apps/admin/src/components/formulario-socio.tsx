'use client';

import {
  esquemaCrearSocio,
  esquemaEditarSocio,
  formatearPesos,
  hoyEnChile,
  type Plan,
  type SocioDetalle,
  SEXOS,
  TEXTO_SEXO,
  textoDuracion,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { Boton } from '@/components/ui/boton';
import { Casilla, Entrada, Selector } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';

interface DatosFormulario {
  rut: string;
  nombre: string;
  apellido: string;
  telefono: string;
  email: string;
  fechaNacimiento: string;
  sexo: string;
  fechaIngreso: string;
  aceptaWhatsapp: boolean;
  aceptaCorreo: boolean;
  activo: boolean;
  planId: string;
  inicio: string;
}

interface PropsFormularioSocio {
  /** Sin socio: alta (con plan y fecha de inicio). Con socio: edición. */
  socio?: SocioDetalle;
  planes?: Plan[];
  alGuardar: (datos: unknown) => Promise<void>;
  alCancelar: () => void;
}

/** Formulario de alta y edición de socio. Valida con los mismos esquemas que la API. */
export function FormularioSocio({
  socio,
  planes = [],
  alGuardar,
  alCancelar,
}: Readonly<PropsFormularioSocio>) {
  const esAlta = socio === undefined;
  // Un socio importado sin RUT lo completa con su propio botón, no por aquí.
  const conRut = socio?.rutPendiente !== true;
  const planesActivos = planes.filter((p) => p.activo);
  const [datos, setDatos] = useState<DatosFormulario>({
    rut: socio?.rut ?? '',
    nombre: socio?.nombre ?? '',
    apellido: socio?.apellido ?? '',
    telefono: socio?.telefono ?? '',
    email: socio?.email ?? '',
    fechaNacimiento: socio?.fechaNacimiento ?? '',
    sexo: socio?.sexo ?? '',
    // En el alta parte con hoy; al editar, lo que tenga.
    fechaIngreso: socio === undefined ? hoyEnChile() : (socio.fechaIngreso ?? ''),
    aceptaWhatsapp: socio?.aceptaWhatsapp ?? false,
    aceptaCorreo: socio?.aceptaCorreo ?? false,
    activo: socio?.activo ?? true,
    planId: planesActivos[0]?.id ?? '',
    inicio: hoyEnChile(),
  });
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const cambiar = <K extends keyof DatosFormulario>(campo: K, valor: DatosFormulario[K]) => {
    setDatos((actuales) => ({ ...actuales, [campo]: valor }));
  };

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setGeneral(null);
    const base = {
      ...(conRut ? { rut: datos.rut } : {}),
      nombre: datos.nombre,
      apellido: datos.apellido,
      // Un socio importado puede no tener teléfono: al editar, en blanco es "sin teléfono".
      telefono: !esAlta && datos.telefono.trim() === '' ? null : datos.telefono,
      email: datos.email.trim() === '' ? null : datos.email,
      fechaNacimiento: datos.fechaNacimiento === '' ? null : datos.fechaNacimiento,
      sexo: datos.sexo === '' ? null : datos.sexo,
      fechaIngreso: datos.fechaIngreso === '' ? null : datos.fechaIngreso,
      aceptaWhatsapp: datos.aceptaWhatsapp,
      aceptaCorreo: datos.aceptaCorreo,
    };
    const resultado = esAlta
      ? validar(esquemaCrearSocio, {
          ...base,
          membresia: { planId: datos.planId, inicio: datos.inicio },
        })
      : validar(esquemaEditarSocio, { ...base, activo: datos.activo });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      await alGuardar(resultado.datos);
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
      <div className="grid gap-4 sm:grid-cols-2">
        {conRut && (
          <Entrada
            etiqueta="RUT"
            placeholder="12.345.678-5"
            value={datos.rut}
            error={errores.rut}
            onChange={(e) => {
              cambiar('rut', e.target.value);
            }}
          />
        )}
        <Entrada
          etiqueta="Teléfono"
          type="tel"
          inputMode="tel"
          placeholder="+56 9 1234 5678"
          value={datos.telefono}
          error={errores.telefono}
          onChange={(e) => {
            cambiar('telefono', e.target.value);
          }}
        />
        <Entrada
          etiqueta="Nombre"
          autoComplete="off"
          value={datos.nombre}
          error={errores.nombre}
          onChange={(e) => {
            cambiar('nombre', e.target.value);
          }}
        />
        <Entrada
          etiqueta="Apellido"
          autoComplete="off"
          value={datos.apellido}
          error={errores.apellido}
          onChange={(e) => {
            cambiar('apellido', e.target.value);
          }}
        />
        <Entrada
          etiqueta="Correo (opcional)"
          type="email"
          inputMode="email"
          value={datos.email}
          error={errores.email}
          onChange={(e) => {
            cambiar('email', e.target.value);
          }}
        />
        <Entrada
          etiqueta="Fecha de nacimiento (opcional)"
          type="date"
          value={datos.fechaNacimiento}
          error={errores.fechaNacimiento}
          onChange={(e) => {
            cambiar('fechaNacimiento', e.target.value);
          }}
        />
        <Entrada
          etiqueta="Fecha de ingreso al gimnasio"
          type="date"
          max={hoyEnChile()}
          value={datos.fechaIngreso}
          error={errores.fechaIngreso}
          onChange={(e) => {
            cambiar('fechaIngreso', e.target.value);
          }}
        />
        <Selector
          etiqueta="Sexo (opcional)"
          value={datos.sexo}
          error={errores.sexo}
          onChange={(e) => {
            cambiar('sexo', e.target.value);
          }}
        >
          <option value="">Sin dato</option>
          {SEXOS.map((sexo) => (
            <option key={sexo} value={sexo}>
              {TEXTO_SEXO[sexo]}
            </option>
          ))}
        </Selector>
      </div>

      <fieldset className="flex flex-col gap-1 rounded-control border border-borde p-4">
        <legend className="px-1 text-sm font-semibold text-text-titulo">Avisos de cobranza</legend>
        <p className="mb-1 text-sm text-text-muted">
          Solo se envían avisos por los canales que el socio autoriza. Se guarda la fecha del
          consentimiento.
        </p>
        <Casilla
          etiqueta="Acepta avisos por WhatsApp"
          descripcion="Requiere un número de celular."
          checked={datos.aceptaWhatsapp}
          error={errores.aceptaWhatsapp}
          onChange={(e) => {
            cambiar('aceptaWhatsapp', e.target.checked);
          }}
        />
        <Casilla
          etiqueta="Acepta avisos por correo"
          descripcion="Requiere un correo."
          checked={datos.aceptaCorreo}
          error={errores.aceptaCorreo}
          onChange={(e) => {
            cambiar('aceptaCorreo', e.target.checked);
          }}
        />
      </fieldset>

      {esAlta ? (
        <fieldset className="grid gap-4 rounded-control border border-borde p-4 sm:grid-cols-2">
          <legend className="px-1 text-sm font-semibold text-text-titulo">Membresía inicial</legend>
          <Selector
            etiqueta="Plan"
            value={datos.planId}
            error={errores['membresia.planId']}
            onChange={(e) => {
              cambiar('planId', e.target.value);
            }}
          >
            {planesActivos.length === 0 && <option value="">No hay planes activos</option>}
            {planesActivos.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.nombre} · {formatearPesos(plan.precio)} · {textoDuracion(plan)}
              </option>
            ))}
          </Selector>
          <Entrada
            etiqueta="Fecha de inicio"
            type="date"
            value={datos.inicio}
            error={errores['membresia.inicio']}
            onChange={(e) => {
              cambiar('inicio', e.target.value);
            }}
          />
        </fieldset>
      ) : (
        <Casilla
          etiqueta="Socio activo"
          descripcion="Un socio inactivo no aparece en el listado ni recibe avisos. Sus datos no se borran."
          checked={datos.activo}
          onChange={(e) => {
            cambiar('activo', e.target.checked);
          }}
        />
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCancelar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          {esAlta ? 'Registrar socio' : 'Guardar cambios'}
        </Boton>
      </div>
    </form>
  );
}
