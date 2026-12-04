'use client';

import {
  esquemaCrearUsuario,
  esquemaUsuarioCreado,
  ETIQUETA_ROL,
  ROLES_DE_GIMNASIO,
  type RolDeGimnasio,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { AVISO_CORREO } from '@/components/gimnasios/formulario-gimnasio';
import { Boton } from '@/components/ui/boton';
import { Entrada, Selector } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';

export const DESCRIPCION_ROL: Record<RolDeGimnasio, string> = {
  admin: 'Administrador: puede todo en el gimnasio, incluidos los usuarios y su suscripción.',
  staff: 'Staff: igual que el administrador, pero no gestiona usuarios ni la suscripción.',
  entrenador: 'Entrenador: socios, pagos y asistencia, sin ver ingresos ni reportes.',
};

export interface UsuarioCreado {
  email: string;
  password: string;
  avisoCorreo: string;
}

/** Alta de un usuario con su rol. `ruta` es la del administrador o la del superadmin. */
export function FormularioUsuario({
  ruta = '/v1/usuarios',
  alCrear,
  alCancelar,
}: Readonly<{
  ruta?: string;
  alCrear: (creado: UsuarioCreado) => void;
  alCancelar: () => void;
}>) {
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
      const creado = await pedir(ruta, {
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
