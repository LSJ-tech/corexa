'use client';

import { esquemaAjustesPlataforma, esquemaEditarAjustes } from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { AreaTexto, Entrada } from '@/components/ui/campo';
import { AlertaFormulario, ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

/** Cada ajuste es un texto que edita el superadmin y se guarda con su propia clave. */
type CampoAjuste = 'datosTransferencia' | 'datosProveedor';

interface DescripcionAjuste {
  campo: CampoAjuste;
  titulo: string;
  etiqueta: string;
  ayuda: string;
  confirmacion: string;
}

function Formulario({
  descripcion,
  inicial,
  alGuardar,
}: Readonly<{ descripcion: DescripcionAjuste; inicial: string; alGuardar: () => void }>) {
  const { campo } = descripcion;
  const [texto, setTexto] = useState(inicial);
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaEditarAjustes, { [campo]: texto });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGeneral(null);
    setGuardando(true);
    try {
      await pedir('/v1/plataforma/ajustes', {
        metodo: 'PUT',
        cuerpo: resultado.datos,
        esquema: esquemaAjustesPlataforma,
      });
      alGuardar();
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="mt-3 flex flex-col gap-3" noValidate>
      <AlertaFormulario mensaje={general} />
      <AreaTexto
        etiqueta={descripcion.etiqueta}
        value={texto}
        maxLength={1000}
        rows={6}
        ayuda={descripcion.ayuda}
        {...(errores[campo] === undefined ? {} : { error: errores[campo] })}
        onChange={(e) => {
          setTexto(e.target.value);
        }}
      />
      <div>
        <Boton type="submit" cargando={guardando} disabled={texto.trim() === inicial.trim()}>
          Guardar datos
        </Boton>
      </div>
    </form>
  );
}

function TarjetaAjuste({ descripcion }: Readonly<{ descripcion: DescripcionAjuste }>) {
  const { avisar } = useAvisos();
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/plataforma/ajustes', { esquema: esquemaAjustesPlataforma }),
    'plataforma-ajustes',
  );
  const valor = datos?.[descripcion.campo] ?? '';
  return (
    <Tarjeta className="mt-5">
      <TituloPanel titulo={descripcion.titulo} />
      {cargando && <Esqueleto filas={1} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && (
        <Formulario
          key={valor}
          descripcion={descripcion}
          inicial={valor}
          alGuardar={() => {
            avisar(descripcion.confirmacion);
            recargar();
          }}
        />
      )}
    </Tarjeta>
  );
}

function FormularioDiaCobro({
  inicial,
  alGuardar,
}: Readonly<{ inicial: number; alGuardar: () => void }>) {
  const [dia, setDia] = useState(String(inicial));
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaEditarAjustes, { diaCobro: Number(dia) });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGeneral(null);
    setGuardando(true);
    try {
      await pedir('/v1/plataforma/ajustes', {
        metodo: 'PUT',
        cuerpo: resultado.datos,
        esquema: esquemaAjustesPlataforma,
      });
      alGuardar();
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="mt-3 flex flex-col gap-3" noValidate>
      <AlertaFormulario mensaje={general} />
      <Entrada
        etiqueta="Día de cobro de los gimnasios"
        inputMode="numeric"
        value={dia}
        maxLength={2}
        ayuda="Todos los meses los gimnasios nuevos pagan este día (del 1 al 28). Cada gimnasio puede tener otro en su suscripción."
        {...(errores.diaCobro === undefined ? {} : { error: errores.diaCobro })}
        onChange={(e) => {
          setDia(e.target.value);
        }}
      />
      <div>
        <Boton type="submit" cargando={guardando} disabled={dia.trim() === String(inicial)}>
          Guardar día de cobro
        </Boton>
      </div>
    </form>
  );
}

function TarjetaDiaCobro() {
  const { avisar } = useAvisos();
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/plataforma/ajustes', { esquema: esquemaAjustesPlataforma }),
    'plataforma-ajustes-dia',
  );
  return (
    <Tarjeta className="mt-5">
      <TituloPanel titulo="Día de cobro" />
      {cargando && <Esqueleto filas={1} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && (
        <FormularioDiaCobro
          key={datos.diaCobro}
          inicial={datos.diaCobro}
          alGuardar={() => {
            avisar('El día de cobro se guardó.');
            recargar();
          }}
        />
      )}
    </Tarjeta>
  );
}

const TRANSFERENCIA: DescripcionAjuste = {
  campo: 'datosTransferencia',
  titulo: 'Datos para transferir',
  etiqueta: 'Datos para transferir',
  ayuda:
    'Lo ve el administrador de cada gimnasio en Mi suscripción. Por ejemplo: banco, tipo y número de cuenta, nombre, RUT y correo para el comprobante.',
  confirmacion: 'Los datos para transferir se guardaron.',
};

const PROVEEDOR: DescripcionAjuste = {
  campo: 'datosProveedor',
  titulo: 'Quién presta el servicio',
  etiqueta: 'Datos del proveedor',
  ayuda:
    'Aparece en los términos de uso que acepta cada gimnasio: nombre completo (o razón social), RUT, domicilio y correo de contacto. Mientras esté vacío, nadie debe aceptar términos. Al formalizar la empresa, cámbialo aquí.',
  confirmacion: 'Los datos del proveedor se guardaron.',
};

/** Los datos bancarios para que te transfieran y el día del mes en que se cobra a los gimnasios. */
export function DatosTransferencia() {
  return (
    <>
      <TarjetaAjuste descripcion={TRANSFERENCIA} />
      <TarjetaDiaCobro />
    </>
  );
}

/** Quién presta el servicio: sale en los términos de uso que acepta cada gimnasio. */
export function DatosProveedor() {
  return <TarjetaAjuste descripcion={PROVEEDOR} />;
}
