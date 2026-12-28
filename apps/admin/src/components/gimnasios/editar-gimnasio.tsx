'use client';

import {
  esquemaDetalleGimnasio,
  esquemaEditarGimnasio,
  esquemaGimnasioEditado,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import type { z } from 'zod';
import { Boton } from '@/components/ui/boton';
import { Casilla, Entrada } from '@/components/ui/campo';
import { AlertaFormulario, ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

export type GimnasioEditado = z.infer<typeof esquemaGimnasioEditado>;
type Detalle = z.infer<typeof esquemaDetalleGimnasio>;

interface Props {
  gimnasioId: string;
  alGuardar: (editado: GimnasioEditado) => void;
  alCancelar: () => void;
}

function Formulario({
  detalle,
  alGuardar,
  alCancelar,
}: Readonly<Omit<Props, 'gimnasioId'> & { detalle: Detalle }>) {
  const { gimnasio, admin } = detalle;
  const [datos, setDatos] = useState({
    nombre: gimnasio.nombre,
    telefono: gimnasio.telefono,
    rut: gimnasio.rut ?? '',
    adminNombre: admin?.nombre ?? '',
    adminEmail: admin?.email ?? '',
  });
  const [listaRescate, setListaRescate] = useState(gimnasio.listaRescate);
  const [actualizarDatos, setActualizarDatos] = useState(gimnasio.actualizarDatos);
  const [carnetSocio, setCarnetSocio] = useState(gimnasio.carnetSocio);
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const cambiar = (campo: keyof typeof datos, valor: string) => {
    setDatos((actuales) => ({ ...actuales, [campo]: valor }));
  };
  const cambiaElCorreo =
    admin !== null && datos.adminEmail.trim().toLowerCase() !== admin.email.toLowerCase();

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setGeneral(null);
    const resultado = validar(esquemaEditarGimnasio, {
      nombre: datos.nombre,
      telefono: datos.telefono,
      rut: datos.rut.trim() === '' ? null : datos.rut,
      ...(admin === null ? {} : { admin: { nombre: datos.adminNombre, email: datos.adminEmail } }),
      // Solo si cambió: una API más antigua rechaza el campo.
      ...(listaRescate === gimnasio.listaRescate ? {} : { listaRescate }),
      ...(actualizarDatos === gimnasio.actualizarDatos ? {} : { actualizarDatos }),
      ...(carnetSocio === gimnasio.carnetSocio ? {} : { carnetSocio }),
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      alGuardar(
        await pedir(`/v1/gimnasios/${gimnasio.id}`, {
          metodo: 'PATCH',
          cuerpo: resultado.datos,
          esquema: esquemaGimnasioEditado,
        }),
      );
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
      setGuardando(false);
    }
  }

  const campo = (clave: keyof typeof datos, etiqueta: string, error: string, tipo = 'text') => (
    <Entrada
      etiqueta={etiqueta}
      type={tipo}
      value={datos[clave]}
      error={errores[error]}
      onChange={(e) => {
        cambiar(clave, e.target.value);
      }}
    />
  );

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      {campo('nombre', 'Nombre del gimnasio', 'nombre')}
      <div className="grid gap-4 sm:grid-cols-2">
        {campo('telefono', 'Teléfono', 'telefono', 'tel')}
        {campo('rut', 'RUT (opcional)', 'rut')}
      </div>
      <fieldset className="flex flex-col gap-4 rounded-control border border-borde p-4">
        <legend className="px-1 text-sm font-semibold text-text-titulo">Administrador</legend>
        {admin === null ? (
          <p className="text-sm text-text-muted">
            Este gimnasio no tiene administrador. Puedes corregir sus datos igual; para crear uno,
            ve a Usuarios.
          </p>
        ) : (
          <>
            {campo('adminNombre', 'Nombre', 'admin.nombre')}
            {campo('adminEmail', 'Correo', 'admin.email', 'email')}
          </>
        )}
        {cambiaElCorreo && (
          <p className="rounded-control bg-surface p-3 text-sm text-text-strong">
            Al cambiar el correo se genera una contraseña temporal nueva y se cierran sus sesiones.
            Si ahora es otra persona, mejor créale su propio usuario en Usuarios: así lo que
            registró la anterior no queda a su nombre.
          </p>
        )}
      </fieldset>
      <Casilla
        etiqueta="Lista de rescate"
        descripcion="Enciéndela solo con la revisión legal del aviso de privacidad."
        checked={listaRescate}
        onChange={(e) => {
          setListaRescate(e.target.checked);
        }}
      />
      <Casilla
        etiqueta="Actualiza tus datos"
        descripcion="Enciéndela solo con la revisión legal del aviso de privacidad."
        checked={actualizarDatos}
        onChange={(e) => {
          setActualizarDatos(e.target.checked);
        }}
      />
      <Casilla
        etiqueta="Mi carnet"
        descripcion="Enciéndela solo si el gimnasio usa la tablet en la entrada."
        checked={carnetSocio}
        onChange={(e) => {
          setCarnetSocio(e.target.checked);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCancelar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          Guardar cambios
        </Boton>
      </div>
    </form>
  );
}

/** Carga los datos actuales del gimnasio y su administrador, y permite corregirlos. */
export function EditarGimnasio({ gimnasioId, alGuardar, alCancelar }: Readonly<Props>) {
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(`/v1/gimnasios/${gimnasioId}`, { esquema: esquemaDetalleGimnasio }),
    gimnasioId,
  );
  if (error !== null) return <ErrorCarga mensaje={error.message} reintentar={recargar} />;
  if (cargando || datos === null) return <Esqueleto filas={4} />;
  return <Formulario detalle={datos} alGuardar={alGuardar} alCancelar={alCancelar} />;
}
