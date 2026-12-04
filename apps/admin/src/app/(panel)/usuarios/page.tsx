'use client';

import {
  esquemaAccesoReenviado,
  esquemaCrearUsuario,
  esquemaUsuario,
  esquemaUsuarioCreado,
  ETIQUETA_ROL,
  ROLES_DE_GIMNASIO,
  type RolDeGimnasio,
  type Usuario,
} from '@corexa/shared';
import { useEffect, useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { PasswordTemporal } from '@/components/password-temporal';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { AVISO_CORREO } from '@/components/gimnasios/formulario-gimnasio';
import { Entrada, Selector } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { AlertaFormulario, ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { CLASE_LISTA } from '@/components/ui/lista';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

const DESCRIPCION_ROL: Record<RolDeGimnasio, string> = {
  admin: 'Administrador: puede todo en el gimnasio, incluidos los usuarios y su suscripción.',
  staff: 'Staff: igual que el administrador, pero no gestiona usuarios ni la suscripción.',
  entrenador: 'Entrenador: socios, pagos y asistencia, sin ver ingresos ni reportes.',
};

interface UsuarioCreado {
  email: string;
  password: string;
  avisoCorreo: string;
}

function FormularioUsuario({
  alCrear,
  alCancelar,
}: Readonly<{ alCrear: (creado: UsuarioCreado) => void; alCancelar: () => void }>) {
  const [nombre, setNombre] = useState('');
  const [email, setEmail] = useState('');
  const [rol, setRol] = useState<RolDeGimnasio>('staff');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaCrearUsuario, { nombre, email, rol });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      const creado = await pedir('/v1/usuarios', {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: esquemaUsuarioCreado,
      });
      alCrear({
        email: creado.usuario.email,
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
      <p className="text-sm text-text-strong">
        Le enviamos un correo con un botón para que cree su propia contraseña.
      </p>
      <AlertaFormulario mensaje={general} />
      <Entrada
        etiqueta="Nombre"
        value={nombre}
        error={errores.nombre}
        onChange={(e) => {
          setNombre(e.target.value);
        }}
      />
      <Entrada
        etiqueta="Correo"
        type="email"
        inputMode="email"
        value={email}
        error={errores.email}
        onChange={(e) => {
          setEmail(e.target.value);
        }}
      />
      <Selector
        etiqueta="Rol"
        value={rol}
        error={errores.rol}
        onChange={(e) => {
          setRol(e.target.value as RolDeGimnasio);
        }}
      >
        {ROLES_DE_GIMNASIO.map((r) => (
          <option key={r} value={r}>
            {ETIQUETA_ROL[r]}
          </option>
        ))}
      </Selector>
      <p className="-mt-2 text-sm text-text-muted">{DESCRIPCION_ROL[rol]}</p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCancelar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          Crear usuario
        </Boton>
      </div>
    </form>
  );
}

export default function PaginaUsuarios() {
  const { usuario: yo } = useSesion();
  const { avisar } = useAvisos();
  const [creando, setCreando] = useState(false);
  const [temporal, setTemporal] = useState<UsuarioCreado | null>(null);
  const [cambiando, setCambiando] = useState<Usuario | null>(null);
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/usuarios', { esquema: z.object({ usuarios: z.array(esquemaUsuario) }) }),
    'usuarios',
  );

  useEffect(() => {
    document.title = 'Usuarios · Corexa Gym';
  }, []);

  async function cambiarEstado(usuario: Usuario) {
    try {
      await pedir(`/v1/usuarios/${usuario.id}`, {
        metodo: 'PATCH',
        cuerpo: { activo: !usuario.activo },
      });
      avisar(
        usuario.activo
          ? `${usuario.nombre} ya no puede entrar.`
          : `${usuario.nombre} puede volver a entrar.`,
      );
      recargar();
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo guardar.', 'error');
    } finally {
      setCambiando(null);
    }
  }

  async function reenviarAcceso(usuario: Usuario) {
    try {
      const { correo } = await pedir(`/v1/usuarios/${usuario.id}/reenviar-acceso`, {
        metodo: 'POST',
        esquema: esquemaAccesoReenviado,
      });
      if (correo === 'enviado') {
        avisar(`Le enviamos el acceso a ${usuario.email}.`);
      } else {
        avisar(AVISO_CORREO[correo].replace(' Entrégala tú.', ''), 'error');
      }
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo enviar el correo.', 'error');
    }
  }

  return (
    <>
      <EncabezadoPagina
        titulo="Usuarios"
        descripcion="Personas que usan el panel en tu gimnasio."
        acciones={
          <Boton
            onClick={() => {
              setCreando(true);
            }}
          >
            Nuevo usuario
          </Boton>
        }
      />
      {cargando && <Esqueleto filas={3} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && (
        <ul className={CLASE_LISTA}>
          {datos.usuarios.map((usuario) => (
            <li
              key={usuario.id}
              className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex flex-col">
                <span className="font-semibold text-text-titulo">{usuario.nombre}</span>
                <span className="text-sm text-text-muted">
                  {usuario.email} · {ETIQUETA_ROL[usuario.rol]}
                </span>
                {usuario.debeCambiarPassword && (
                  <span className="text-sm text-text-muted">Aún no crea su contraseña</span>
                )}
              </div>
              <div className="flex items-center gap-3">
                {!usuario.activo && <EtiquetaEstado estado="inactivo" />}
                {usuario.debeCambiarPassword && usuario.activo && !usuario.esSoporte && (
                  <Boton
                    variante="secundario"
                    onClick={() => {
                      void reenviarAcceso(usuario);
                    }}
                  >
                    Reenviar acceso
                  </Boton>
                )}
                {!usuario.esSoporte && usuario.id !== yo?.id && (
                  <Boton
                    variante={usuario.activo ? 'secundario' : 'primario'}
                    onClick={() => {
                      setCambiando(usuario);
                    }}
                  >
                    {usuario.activo ? 'Desactivar' : 'Activar'}
                  </Boton>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialogo
        abierto={creando}
        titulo="Nuevo usuario"
        alCerrar={() => {
          setCreando(false);
        }}
      >
        {creando && (
          <FormularioUsuario
            alCancelar={() => {
              setCreando(false);
            }}
            alCrear={(creado) => {
              setCreando(false);
              setTemporal(creado);
              recargar();
            }}
          />
        )}
      </Dialogo>
      <PasswordTemporal
        datos={temporal}
        alCerrar={() => {
          setTemporal(null);
        }}
      />
      <Dialogo
        abierto={cambiando !== null}
        titulo={cambiando?.activo === true ? '¿Desactivar este usuario?' : '¿Activar este usuario?'}
        alCerrar={() => {
          setCambiando(null);
        }}
      >
        {cambiando !== null && (
          <>
            <p className="mb-6 text-text-strong">
              {cambiando.activo
                ? `${cambiando.nombre} no podrá entrar al panel y se cerrarán sus sesiones abiertas.`
                : `${cambiando.nombre} podrá volver a entrar con su contraseña.`}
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
