'use client';

import { esquemaUsuario, ETIQUETA_ROL, type Usuario } from '@corexa/shared';
import { useState } from 'react';
import { z } from 'zod';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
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
  const [correo, setCorreo] = useState('');
  const [general, setGeneral] = useState<string | null>(null);
  const [eliminando, setEliminando] = useState(false);
  const coincide = correo.trim().toLowerCase() === usuario.email.toLowerCase();

  async function eliminar(evento: { preventDefault: () => void }) {
    evento.preventDefault();
    if (!coincide) return;
    setGeneral(null);
    setEliminando(true);
    try {
      await pedir(`/v1/gimnasios/${gimnasioId}/usuarios/${usuario.id}`, { metodo: 'DELETE' });
      alEliminar();
    } catch (error_) {
      setGeneral(erroresDeApi(error_).general ?? 'No se pudo eliminar al usuario.');
      setEliminando(false);
    }
  }

  return (
    <form onSubmit={(e) => void eliminar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <p className="text-text-strong">
        Se borrará a <strong>{usuario.nombre}</strong> ({usuario.email}) y su correo quedará libre
        para crearlo de nuevo. Solo se puede si nunca registró pagos, ingresos ni nada más.{' '}
        <strong>No se puede deshacer.</strong>
      </p>
      <Entrada
        etiqueta="Para confirmar, escribe su correo"
        autoComplete="off"
        value={correo}
        onChange={(e) => {
          setCorreo(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar} disabled={eliminando}>
          Cancelar
        </Boton>
        <Boton type="submit" variante="peligro" cargando={eliminando} disabled={!coincide}>
          Eliminar usuario
        </Boton>
      </div>
    </form>
  );
}

/** Los usuarios de un gimnasio, para que el superadmin quite uno creado por error. */
export function UsuariosDelGimnasio({ gimnasioId }: Readonly<{ gimnasioId: string }>) {
  const { avisar } = useAvisos();
  const [porEliminar, setPorEliminar] = useState<Usuario | null>(null);
  const consulta = useConsulta(
    () =>
      pedir(`/v1/gimnasios/${gimnasioId}/usuarios`, {
        esquema: z.object({ usuarios: z.array(esquemaUsuario) }),
      }),
    `usuarios-gimnasio-${gimnasioId}`,
  );

  return (
    <Tarjeta>
      <TituloPanel titulo="Usuarios" />
      {consulta.error !== null && (
        <ErrorCarga mensaje={consulta.error.message} reintentar={consulta.recargar} />
      )}
      {consulta.datos !== null && (
        <ul className="mt-2 flex flex-col gap-3 text-sm">
          {consulta.datos.usuarios.map((u) => (
            <li key={u.id} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-medium text-text-titulo">{u.nombre}</p>
                <p className="truncate text-text-muted">
                  {u.email} · {ETIQUETA_ROL[u.rol]}
                  {u.activo ? '' : ' · Desactivado'}
                </p>
              </div>
              {(u.rol === 'staff' || u.rol === 'entrenador') && (
                <Boton
                  variante="secundario"
                  onClick={() => {
                    setPorEliminar(u);
                  }}
                >
                  Eliminar
                </Boton>
              )}
            </li>
          ))}
        </ul>
      )}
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
    </Tarjeta>
  );
}
