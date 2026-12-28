'use client';

import {
  esquemaAccesoReenviado,
  esquemaUsuario,
  ETIQUETA_ROL,
  ROLES_DE_GIMNASIO,
  type RolDeGimnasio,
  type Usuario,
} from '@corexa/shared';
import { useState } from 'react';
import { z } from 'zod';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { PasswordTemporal } from '@/components/password-temporal';
import { EliminarDatosUsuario } from '@/components/gimnasios/eliminar-datos-usuario';
import { AVISO_CORREO } from '@/components/gimnasios/formulario-gimnasio';
import { FormularioUsuario, type UsuarioCreado } from '@/components/usuarios/formulario-usuario';
import { Selector } from '@/components/ui/campo';
import { ConfirmarEscribiendo } from '@/components/ui/confirmar-escribiendo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario, ErrorCarga } from '@/components/ui/estados';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

interface FormularioProps {
  gimnasioId: string;
  usuario: Usuario;
  alEliminar: () => void;
  alCerrar: () => void;
}

function Formulario({ gimnasioId, usuario, alEliminar, alCerrar }: Readonly<FormularioProps>) {
  return (
    <ConfirmarEscribiendo
      etiqueta="Para confirmar, escribe su correo"
      esperado={usuario.email}
      textoBoton="Eliminar usuario"
      mensajeFalla="No se pudo eliminar al usuario."
      enviar={() =>
        pedir(`/v1/gimnasios/${gimnasioId}/usuarios/${usuario.id}`, { metodo: 'DELETE' })
      }
      alEliminar={alEliminar}
      alCerrar={alCerrar}
    >
      <p className="text-text-strong">
        Se borrará a <strong>{usuario.nombre}</strong> ({usuario.email}) y su correo quedará libre
        para crearlo de nuevo. Solo se puede si nunca registró pagos, ingresos ni nada más.{' '}
        <strong>No se puede deshacer.</strong>
      </p>
    </ConfirmarEscribiendo>
  );
}

function FormularioRol({
  gimnasioId,
  usuario,
  alGuardar,
  alCerrar,
}: Readonly<{
  gimnasioId: string;
  usuario: Usuario;
  alGuardar: () => void;
  alCerrar: () => void;
}>) {
  const [rol, setRol] = useState<RolDeGimnasio>(
    (ROLES_DE_GIMNASIO as readonly string[]).includes(usuario.rol)
      ? (usuario.rol as RolDeGimnasio)
      : 'staff',
  );
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar(evento: { preventDefault: () => void }) {
    evento.preventDefault();
    setGeneral(null);
    setGuardando(true);
    try {
      await pedir(`/v1/gimnasios/${gimnasioId}/usuarios/${usuario.id}/rol`, {
        metodo: 'PATCH',
        cuerpo: { rol },
      });
      alGuardar();
    } catch (error_) {
      setGeneral(erroresDeApi(error_).general ?? 'No se pudo cambiar el rol.');
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={(e) => void guardar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <p className="text-text-strong">
        <strong>{usuario.nombre}</strong> ({usuario.email}) hoy es {ETIQUETA_ROL[usuario.rol]}. El
        cambio vale en cuanto renueve su sesión, y deja de ver lo que el nuevo rol no permite.
      </p>
      <Selector
        etiqueta="Rol"
        value={rol}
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
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar} disabled={guardando}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando} disabled={rol === usuario.rol}>
          Guardar rol
        </Boton>
      </div>
    </form>
  );
}

/**
 * Los usuarios de un gimnasio, para el superadmin: crear con rol y correo de acceso,
 * reenviar el acceso, asignar el rol, quitar a uno creado por error y eliminar los datos de una
 * cuenta a pedido.
 */
export function UsuariosDelGimnasio({
  gimnasioId,
  gimnasioActivo,
  alEliminarDatos,
}: Readonly<{ gimnasioId: string; gimnasioActivo: boolean; alEliminarDatos: () => void }>) {
  const { avisar } = useAvisos();
  const [porEliminar, setPorEliminar] = useState<Usuario | null>(null);
  const [creando, setCreando] = useState(false);
  const [temporal, setTemporal] = useState<UsuarioCreado | null>(null);
  const [cambiandoRol, setCambiandoRol] = useState<Usuario | null>(null);
  const [porEliminarDatos, setPorEliminarDatos] = useState<Usuario | null>(null);

  async function reenviarAcceso(usuario: Usuario) {
    try {
      const { correo } = await pedir(
        `/v1/gimnasios/${gimnasioId}/usuarios/${usuario.id}/reenviar-acceso`,
        { metodo: 'POST', esquema: esquemaAccesoReenviado },
      );
      if (correo === 'enviado') {
        avisar(`Le enviamos el acceso a ${usuario.email}.`);
      } else {
        avisar(AVISO_CORREO[correo].replace(' Entrégala tú.', ''), 'error');
      }
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo enviar el correo.', 'error');
    }
  }

  const consulta = useConsulta(
    () =>
      pedir(`/v1/gimnasios/${gimnasioId}/usuarios`, {
        esquema: z.object({ usuarios: z.array(esquemaUsuario) }),
      }),
    `usuarios-gimnasio-${gimnasioId}`,
  );

  return (
    <Tarjeta>
      <div className="flex items-center justify-between gap-3">
        <TituloPanel titulo="Usuarios" />
        <Boton
          variante="secundario"
          className="whitespace-nowrap"
          onClick={() => {
            setCreando(true);
          }}
        >
          Nuevo usuario
        </Boton>
      </div>
      {consulta.error !== null && (
        <ErrorCarga mensaje={consulta.error.message} reintentar={consulta.recargar} />
      )}
      {consulta.datos !== null && (
        <ul className="mt-2 flex flex-col gap-3 text-sm">
          {consulta.datos.usuarios.map((u) => {
            // Desactivada, o en un gimnasio cerrado: se pueden eliminar sus datos a pedido.
            const sinAcceso = !u.activo || !gimnasioActivo;
            return (
              <li
                key={u.id}
                className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-text-titulo">{u.nombre}</p>
                  <p className="truncate text-text-muted">
                    {u.datosEliminados ? 'Datos eliminados' : u.email} · {ETIQUETA_ROL[u.rol]}
                    {u.activo ? '' : ' · Desactivado'}
                  </p>
                </div>
                {!u.datosEliminados && (
                  <div className="flex flex-wrap items-center gap-2 *:whitespace-nowrap sm:justify-end">
                    {u.debeCambiarPassword && u.activo && (
                      <Boton
                        variante="secundario"
                        onClick={() => {
                          void reenviarAcceso(u);
                        }}
                      >
                        Reenviar acceso
                      </Boton>
                    )}
                    {u.rol !== 'superadmin' && (
                      <Boton
                        variante="secundario"
                        onClick={() => {
                          setCambiandoRol(u);
                        }}
                      >
                        Cambiar rol
                      </Boton>
                    )}
                    {!sinAcceso && (u.rol === 'staff' || u.rol === 'entrenador') && (
                      <Boton
                        variante="secundario"
                        onClick={() => {
                          setPorEliminar(u);
                        }}
                      >
                        Eliminar
                      </Boton>
                    )}
                    {sinAcceso && u.rol !== 'superadmin' && (
                      <Boton
                        variante="secundario"
                        onClick={() => {
                          setPorEliminarDatos(u);
                        }}
                      >
                        Eliminar sus datos
                      </Boton>
                    )}
                  </div>
                )}
              </li>
            );
          })}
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
            ruta={`/v1/gimnasios/${gimnasioId}/usuarios`}
            alCancelar={() => {
              setCreando(false);
            }}
            alCrear={(creado) => {
              setCreando(false);
              setTemporal(creado);
              consulta.recargar();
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
        abierto={cambiandoRol !== null}
        titulo="Cambiar el rol"
        alCerrar={() => {
          setCambiandoRol(null);
        }}
      >
        {cambiandoRol !== null && (
          <FormularioRol
            gimnasioId={gimnasioId}
            usuario={cambiandoRol}
            alGuardar={() => {
              avisar(`Se cambió el rol de ${cambiandoRol.nombre}.`);
              setCambiandoRol(null);
              consulta.recargar();
            }}
            alCerrar={() => {
              setCambiandoRol(null);
            }}
          />
        )}
      </Dialogo>
      <Dialogo
        abierto={porEliminar !== null}
        titulo="¿Eliminar este usuario?"
        alCerrar={() => {
          setPorEliminar(null);
        }}
      >
        {porEliminar !== null && (
          <Formulario
            gimnasioId={gimnasioId}
            usuario={porEliminar}
            alEliminar={() => {
              avisar(`${porEliminar.nombre} se eliminó.`);
              setPorEliminar(null);
              consulta.recargar();
            }}
            alCerrar={() => {
              setPorEliminar(null);
            }}
          />
        )}
      </Dialogo>
      <Dialogo
        abierto={porEliminarDatos !== null}
        titulo="¿Eliminar los datos de esta cuenta?"
        alCerrar={() => {
          setPorEliminarDatos(null);
        }}
      >
        {porEliminarDatos !== null && (
          <EliminarDatosUsuario
            gimnasioId={gimnasioId}
            usuario={porEliminarDatos}
            alEliminar={() => {
              avisar(`Se eliminaron los datos de ${porEliminarDatos.nombre}.`);
              setPorEliminarDatos(null);
              consulta.recargar();
              // El administrador que muestra la página puede cambiar.
              alEliminarDatos();
            }}
            alCerrar={() => {
              setPorEliminarDatos(null);
            }}
          />
        )}
      </Dialogo>
    </Tarjeta>
  );
}
