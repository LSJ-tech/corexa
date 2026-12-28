'use client';

import { esquemaAccesoReenviado, esquemaUsuario, ETIQUETA_ROL, type Usuario } from '@corexa/shared';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { PasswordTemporal } from '@/components/password-temporal';
import { FormularioUsuario, type UsuarioCreado } from '@/components/usuarios/formulario-usuario';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { AVISO_CORREO } from '@/components/gimnasios/formulario-gimnasio';
import { Dialogo } from '@/components/ui/dialogo';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { CLASE_LISTA } from '@/components/ui/lista';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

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
                  {usuario.datosEliminados ? 'Datos eliminados' : usuario.email} ·{' '}
                  {ETIQUETA_ROL[usuario.rol]}
                </span>
                {usuario.debeCambiarPassword && !usuario.datosEliminados && (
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
                {!usuario.datosEliminados && !usuario.esSoporte && usuario.id !== yo?.id && (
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
