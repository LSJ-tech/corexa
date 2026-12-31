'use client';

import {
  esquemaRespuestaFirma,
  esquemaResponderFirma,
  formatearFecha,
  formatearTelefono,
  MENSAJE_RUT_NO_COINCIDE,
  type DatosFirma,
  type FechaISO,
  type ResponderFirma,
} from '@corexa/shared';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { PermisosDelAdulto } from '@/components/datos-socio/permisos-del-adulto';
import { SelectorRelacion } from '@/components/datos-socio/selector-relacion';
import { Boton } from '@/components/ui/boton';
import { Casilla, Entrada } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import type { Final } from './firma';

type Datos = Extract<DatosFirma, { tipo: 'datos' }>;
type Decision = ResponderFirma['decision'];

function DatosDelMenor({ menor }: Readonly<{ menor: Datos['menor'] }>) {
  const filas = [
    ['Nombre', `${menor.nombre} ${menor.apellido}`],
    ['Fecha de nacimiento', formatearFecha(menor.fechaNacimiento as FechaISO)],
    ['Celular', formatearTelefono(menor.telefono)],
    ...(menor.correo === null ? [] : [['Correo', menor.correo]]),
  ];
  return (
    <dl className="grid gap-2 rounded-control border border-borde px-3 py-2">
      {filas.map(([etiqueta, valor]) => (
        <div key={etiqueta} className="flex flex-col">
          <dt className="text-sm text-text-muted">{etiqueta}</dt>
          <dd className="cifras font-medium break-words text-text-titulo">{valor}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Los datos del menor y la respuesta del adulto. */
export function Responder({
  ruta,
  rut,
  datos,
  alTerminar,
}: Readonly<{ ruta: string; rut: string; datos: Datos; alTerminar: (final: Final) => void }>) {
  const [nombre, setNombre] = useState(datos.adulto.nombre);
  const [rutAdulto, setRutAdulto] = useState('');
  const [relacion, setRelacion] = useState<string>(datos.adulto.relacion);
  const [aceptaCorreo, setAceptaCorreo] = useState(false);
  const [aceptaWhatsapp, setAceptaWhatsapp] = useState(false);
  const [mayorDeEdad, setMayorDeEdad] = useState(false);
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState<Decision | null>(null);
  const formulario = useRef<HTMLFormElement>(null);

  // Con los errores ya a la vista, el foco va al primer campo que hay que corregir.
  useEffect(() => {
    formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errores]);

  async function responder(decision: Decision) {
    setGeneral(null);
    const resultado = validar(esquemaResponderFirma, {
      decision,
      rut,
      nombre,
      rutAdulto,
      relacion,
      mayorDeEdad,
      aceptaCorreo,
      aceptaWhatsapp,
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setEnviando(decision);
    try {
      const respuesta = await pedir(`${ruta}/responder`, {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: esquemaRespuestaFirma,
      });
      if (respuesta.tipo !== 'rut_equivocado') {
        alTerminar(respuesta);
        return;
      }
      setGeneral(MENSAJE_RUT_NO_COINCIDE);
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
    }
    setEnviando(null);
  }

  function autorizar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    void responder('autorizar');
  }

  return (
    <form ref={formulario} onSubmit={autorizar} className="flex flex-col gap-4" noValidate>
      <DatosDelMenor menor={datos.menor} />
      {datos.texto.map((parrafo) => (
        <p key={parrafo} className="text-sm text-text-strong">
          {parrafo}
        </p>
      ))}
      <Entrada
        etiqueta="Tu nombre completo"
        autoComplete="name"
        autoCapitalize="words"
        value={nombre}
        error={errores.nombre}
        onChange={(e) => {
          setNombre(e.target.value);
        }}
      />
      <Entrada
        etiqueta="Tu RUT"
        autoComplete="off"
        autoCapitalize="characters"
        placeholder="12.345.678-5"
        value={rutAdulto}
        error={errores.rutAdulto}
        onChange={(e) => {
          setRutAdulto(e.target.value);
        }}
      />
      <SelectorRelacion
        etiqueta={`¿Qué eres de ${datos.menor.nombre}?`}
        valor={relacion}
        error={errores.relacion}
        alCambiar={setRelacion}
      />
      <div className="flex flex-col">
        <PermisosDelAdulto
          gimnasio={datos.gimnasio}
          aceptaCorreo={aceptaCorreo}
          aceptaWhatsapp={aceptaWhatsapp}
          errorCorreo={errores.aceptaCorreo}
          alCorreo={setAceptaCorreo}
          alWhatsapp={setAceptaWhatsapp}
        />
        <Casilla
          etiqueta="Tengo 18 años o más y puedo autorizar el uso de sus datos"
          checked={mayorDeEdad}
          error={errores.mayorDeEdad}
          onChange={(e) => {
            setMayorDeEdad(e.target.checked);
          }}
        />
      </div>
      <AlertaFormulario mensaje={general} />
      <Boton
        type="submit"
        cargando={enviando === 'autorizar'}
        disabled={enviando !== null}
        anchoCompleto
      >
        Autorizar
      </Boton>
      <Boton
        variante="secundario"
        cargando={enviando === 'rechazar'}
        disabled={enviando !== null}
        anchoCompleto
        onClick={() => void responder('rechazar')}
      >
        No autorizo
      </Boton>
    </form>
  );
}
