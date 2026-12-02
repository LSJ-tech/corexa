'use client';

import { esquemaCrearGimnasio, esquemaGimnasioCreado, type EnvioBienvenida } from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';

export const AVISO_CORREO: Record<EnvioBienvenida, string> = {
  enviado: 'Le enviamos por correo un botón para crear su contraseña; esta es el respaldo.',
  simulado: 'El correo está en modo simulado: no se envió nada. Entrégala tú.',
  no_permitido: 'No se envió por correo: la dirección no está en la lista de prueba. Entrégala tú.',
  fallido: 'No pudimos enviar el correo. Entrégala tú.',
};

export interface Temporal {
  email: string;
  password: string;
  avisoCorreo: string;
}

export function FormularioGimnasio({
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
