'use client';

import {
  esquemaCrearGimnasio,
  esquemaGimnasio,
  esquemaGimnasioCreado,
  formatearTelefono,
  type EnvioBienvenida,
  type Gimnasio,
} from '@corexa/shared';
import { useEffect, useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { EditarGimnasio, type GimnasioEditado } from '@/components/gimnasios/editar-gimnasio';
import { EntrarComoSoporte } from '@/components/gimnasios/entrar-soporte';
import { PasswordTemporal } from '@/components/password-temporal';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { AlertaFormulario, ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { CLASE_LISTA } from '@/components/ui/lista';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

const AVISO_CORREO: Record<EnvioBienvenida, string> = {
  enviado: 'Le enviamos por correo un botón para crear su contraseña; esta es el respaldo.',
  simulado: 'El correo está en modo simulado: no se envió nada. Entrégala tú.',
  no_permitido: 'No se envió por correo: la dirección no está en la lista de prueba. Entrégala tú.',
  fallido: 'No pudimos enviar el correo. Entrégala tú.',
};

interface Temporal {
  email: string;
  password: string;
  avisoCorreo: string;
}

function FormularioGimnasio({
  alCrear,
  alCancelar,
}: Readonly<{ alCrear: (temporal: Temporal) => void; alCancelar: () => void }>) {
  const [datos, setDatos] = useState({
    nombre: '',
    telefono: '',
    rut: '',
    adminNombre: '',
    adminEmail: '',
  });
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const cambiar = (campo: keyof typeof datos, valor: string) => {
    setDatos((actuales) => ({ ...actuales, [campo]: valor }));
  };

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaCrearGimnasio, {
      nombre: datos.nombre,
      telefono: datos.telefono,
      rut: datos.rut.trim() === '' ? null : datos.rut,
      admin: { nombre: datos.adminNombre, email: datos.adminEmail },
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      const creado = await pedir('/v1/gimnasios', {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: esquemaGimnasioCreado,
      });
      alCrear({
        email: creado.admin.email,
        password: creado.passwordTemporal,
        avisoCorreo: AVISO_CORREO[creado.correo],
      });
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
        etiqueta="Nombre del gimnasio"
        value={datos.nombre}
        error={errores.nombre}
        onChange={(e) => {
          cambiar('nombre', e.target.value);
        }}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Entrada
          etiqueta="Teléfono"
          type="tel"
          value={datos.telefono}
          error={errores.telefono}
          onChange={(e) => {
            cambiar('telefono', e.target.value);
          }}
        />
        <Entrada
          etiqueta="RUT (opcional)"
          value={datos.rut}
          error={errores.rut}
          onChange={(e) => {
            cambiar('rut', e.target.value);
          }}
        />
      </div>
      <fieldset className="flex flex-col gap-4 rounded-control border border-borde p-4">
        <legend className="px-1 text-sm font-semibold text-text-titulo">
          Administrador inicial
        </legend>
        <Entrada
          etiqueta="Nombre"
          value={datos.adminNombre}
          error={errores['admin.nombre']}
          onChange={(e) => {
            cambiar('adminNombre', e.target.value);
          }}
        />
        <Entrada
          etiqueta="Correo"
          type="email"
          value={datos.adminEmail}
          error={errores['admin.email']}
          onChange={(e) => {
            cambiar('adminEmail', e.target.value);
          }}
        />
      </fieldset>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCancelar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          Crear gimnasio
        </Boton>
      </div>
    </form>
  );
}

export default function PaginaGimnasios() {
  const { avisar } = useAvisos();
  const [creando, setCreando] = useState(false);
  const [temporal, setTemporal] = useState<Temporal | null>(null);
  const [eliminando, setEliminando] = useState<Gimnasio | null>(null);
  const [cambiando, setCambiando] = useState<Gimnasio | null>(null);
  const [editando, setEditando] = useState<Gimnasio | null>(null);
  const [entrando, setEntrando] = useState<Gimnasio | null>(null);
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/gimnasios', { esquema: z.object({ gimnasios: z.array(esquemaGimnasio) }) }),
    'gimnasios',
  );

  useEffect(() => {
    document.title = 'Gimnasios · COREXA Gym';
  }, []);

  function guardado({ gimnasio, admin, passwordTemporal, correo }: GimnasioEditado) {
    setEditando(null);
    avisar(`${gimnasio.nombre} se actualizó.`);
    if (passwordTemporal !== null && correo !== null) {
      setTemporal({
        email: admin.email,
        password: passwordTemporal,
        avisoCorreo: AVISO_CORREO[correo],
      });
    }
    recargar();
  }

  async function cambiarEstado(gimnasio: Gimnasio) {
    try {
      await pedir(`/v1/gimnasios/${gimnasio.id}/estado`, {
        metodo: 'PATCH',
        cuerpo: { activo: !gimnasio.activo },
      });
      avisar(
        gimnasio.activo
          ? `${gimnasio.nombre} quedó desactivado.`
          : `${gimnasio.nombre} quedó activo.`,
      );
      recargar();
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo guardar.', 'error');
    } finally {
      setCambiando(null);
    }
  }

  async function eliminar(gimnasio: Gimnasio) {
    try {
      await pedir(`/v1/gimnasios/${gimnasio.id}`, { metodo: 'DELETE' });
      avisar(`${gimnasio.nombre} se eliminó.`);
      recargar();
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo eliminar.', 'error');
    } finally {
      setEliminando(null);
    }
  }

  return (
    <>
      <EncabezadoPagina
        titulo="Gimnasios"
        descripcion="Gimnasios clientes de COREXA Gym. Cada acción queda auditada."
        acciones={
          <Boton
            onClick={() => {
              setCreando(true);
            }}
          >
            Nuevo gimnasio
          </Boton>
        }
      />
      {cargando && <Esqueleto filas={3} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && datos.gimnasios.length === 0 && (
        <EstadoVacio titulo="Aún no hay gimnasios" />
      )}
      {datos !== null && !cargando && datos.gimnasios.length > 0 && (
        <ul className={CLASE_LISTA}>
          {datos.gimnasios.map((gimnasio) => (
            <li
              key={gimnasio.id}
              className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex flex-col">
                <span className="font-semibold text-text-titulo">{gimnasio.nombre}</span>
                <span className="cifras text-sm text-text-muted">
                  {formatearTelefono(gimnasio.telefono)} · Aviso {gimnasio.diasAviso} días · Gracia{' '}
                  {gimnasio.diasGracia} días
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {!gimnasio.activo && <EtiquetaEstado estado="inactivo" />}
                {gimnasio.activo && (
                  <Boton
                    variante="secundario"
                    onClick={() => {
                      setEntrando(gimnasio);
                    }}
                  >
                    <span>Entrar</span>
                    <span className="sr-only"> a {gimnasio.nombre}</span>
                  </Boton>
                )}
                <Boton
                  variante="secundario"
                  onClick={() => {
                    setEditando(gimnasio);
                  }}
                >
                  <span>Editar</span>
                  <span className="sr-only"> {gimnasio.nombre}</span>
                </Boton>
                <Boton
                  variante={gimnasio.activo ? 'secundario' : 'primario'}
                  onClick={() => {
                    setCambiando(gimnasio);
                  }}
                >
                  {gimnasio.activo ? 'Desactivar' : 'Activar'}
                </Boton>
                <Boton
                  variante="secundario"
                  onClick={() => {
                    setEliminando(gimnasio);
                  }}
                >
                  <span>Eliminar</span>
                  <span className="sr-only"> {gimnasio.nombre}</span>
                </Boton>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialogo
        abierto={creando}
        titulo="Nuevo gimnasio"
        alCerrar={() => {
          setCreando(false);
        }}
      >
        {creando && (
          <FormularioGimnasio
            alCancelar={() => {
              setCreando(false);
            }}
            alCrear={(nuevo) => {
              setCreando(false);
              setTemporal(nuevo);
              recargar();
            }}
          />
        )}
      </Dialogo>
      <Dialogo
        abierto={editando !== null}
        titulo="Editar gimnasio"
        alCerrar={() => {
          setEditando(null);
        }}
      >
        {editando !== null && (
          <EditarGimnasio
            gimnasioId={editando.id}
            alGuardar={guardado}
            alCancelar={() => {
              setEditando(null);
            }}
          />
        )}
      </Dialogo>
      <EntrarComoSoporte
        gimnasio={entrando}
        alCerrar={() => {
          setEntrando(null);
        }}
      />
      <PasswordTemporal
        datos={temporal}
        alCerrar={() => {
          setTemporal(null);
        }}
      />
      <Dialogo
        abierto={eliminando !== null}
        titulo="¿Eliminar este gimnasio?"
        alCerrar={() => {
          setEliminando(null);
        }}
      >
        {eliminando !== null && (
          <>
            <p className="mb-6 text-text-strong">
              Se borrarán {eliminando.nombre}, su administrador, sus usuarios y sus planes. Solo se
              puede si no tiene socios. <strong>No se puede deshacer.</strong>
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Boton
                variante="secundario"
                onClick={() => {
                  setEliminando(null);
                }}
              >
                Cancelar
              </Boton>
              <Boton
                variante="peligro"
                onClick={() => {
                  void eliminar(eliminando);
                }}
              >
                Eliminar gimnasio
              </Boton>
            </div>
          </>
        )}
      </Dialogo>
      <Dialogo
        abierto={cambiando !== null}
        titulo={
          cambiando?.activo === true ? '¿Desactivar este gimnasio?' : '¿Activar este gimnasio?'
        }
        alCerrar={() => {
          setCambiando(null);
        }}
      >
        {cambiando !== null && (
          <>
            <p className="mb-6 text-text-strong">
              {cambiando.activo
                ? `Nadie de ${cambiando.nombre} podrá entrar al panel y se cerrarán todas sus sesiones. Sus datos se conservan.`
                : `Los usuarios de ${cambiando.nombre} podrán volver a entrar.`}
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Boton
                variante="secundario"
                onClick={() => {
                  setCambiando(null);
                }}
              >
                Cancelar
              </Boton>
              <Boton
                variante={cambiando.activo ? 'peligro' : 'primario'}
                onClick={() => {
                  void cambiarEstado(cambiando);
                }}
              >
                {cambiando.activo ? 'Desactivar' : 'Activar'}
              </Boton>
            </div>
          </>
        )}
      </Dialogo>
    </>
  );
}
