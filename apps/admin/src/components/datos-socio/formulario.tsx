'use client';

import {
  avisoDeRutLargo,
  esFechaDeMenor,
  esquemaEnviarDatos,
  esquemaRespuestaEnviarDatos,
  hoyEnChile,
  MENSAJE_AVISO_MENOR,
} from '@corexa/shared';
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type SubmitEvent,
} from 'react';
import { Boton } from '@/components/ui/boton';
import { Casilla, Entrada } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { AdultoDelMenor } from './adulto-del-menor';

const VACIO = {
  nombre: '',
  apellido: '',
  rut: '',
  fechaNacimiento: '',
  telefono: '',
  email: '',
};
type Clave = keyof typeof VACIO;

/** En el orden de la pantalla, con el teclado y el autocompletado de cada uno. */
const CAMPOS: ({ clave: Clave; etiqueta: string } & InputHTMLAttributes<HTMLInputElement>)[] = [
  { clave: 'nombre', etiqueta: 'Nombre', autoComplete: 'given-name', autoCapitalize: 'words' },
  { clave: 'apellido', etiqueta: 'Apellido', autoComplete: 'family-name', autoCapitalize: 'words' },
  // Sin autocompletado: el RUT no queda guardado en el celular.
  {
    clave: 'rut',
    etiqueta: 'RUT',
    autoComplete: 'off',
    autoCapitalize: 'characters',
    placeholder: '12.345.678-5',
  },
  { clave: 'fechaNacimiento', etiqueta: 'Fecha de nacimiento', type: 'date', autoComplete: 'bday' },
  {
    clave: 'telefono',
    etiqueta: 'Celular',
    type: 'tel',
    inputMode: 'tel',
    autoComplete: 'tel',
    placeholder: '+56 9 1234 5678',
  },
  {
    clave: 'email',
    etiqueta: 'Correo',
    type: 'email',
    inputMode: 'email',
    autoComplete: 'email',
  },
];

/** Lo que el socio escribe en su celular para que recepción lo revise. */
export function FormularioMisDatos({
  codigo,
  gimnasio,
}: Readonly<{ codigo: string; gimnasio: string }>) {
  const [datos, setDatos] = useState(VACIO);
  const [adulto, setAdulto] = useState({ nombre: '', relacion: '', correo: '' });
  const [aceptaWhatsapp, setAceptaWhatsapp] = useState(false);
  const [aceptaCorreo, setAceptaCorreo] = useState(false);
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [listo, setListo] = useState<string | null>(null);
  const formulario = useRef<HTMLFormElement>(null);

  // Con los errores ya a la vista, el foco va al primer campo que hay que corregir.
  useEffect(() => {
    formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errores]);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setGeneral(null);
    const resultado = validar(esquemaEnviarDatos, {
      ...datos,
      aceptaWhatsapp,
      aceptaCorreo,
      adulto,
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setEnviando(true);
    try {
      const respuesta = await pedir(`/v1/mis-datos/${encodeURIComponent(codigo)}`, {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: esquemaRespuestaEnviarDatos,
      });
      setListo(respuesta.mensaje);
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
      setEnviando(false);
    }
  }

  if (listo !== null) {
    return <output className="block text-lg font-semibold text-text-titulo">{listo}</output>;
  }

  const ayudaDelRut = avisoDeRutLargo(datos.rut) ?? 'Si tienes un RUT provisorio, escríbelo aquí.';

  // Un menor no marca permisos, eso lo hace su adulto; su correo es opcional.
  const esMenor = esFechaDeMenor(datos.fechaNacimiento);

  return (
    <form
      ref={formulario}
      onSubmit={(e) => void enviar(e)}
      className="flex flex-col gap-4 text-left"
      noValidate
    >
      {CAMPOS.map(({ clave, etiqueta, ...entrada }) => (
        <Fragment key={clave}>
          <Entrada
            {...entrada}
            // Se calcula al mostrar: en la lista de campos quedaría fija desde que se cargó.
            max={clave === 'fechaNacimiento' ? hoyEnChile() : undefined}
            etiqueta={clave === 'email' && esMenor ? 'Tu correo (si tienes)' : etiqueta}
            value={datos[clave]}
            error={errores[clave]}
            ayuda={clave === 'rut' ? ayudaDelRut : undefined}
            onChange={(e) => {
              const { value } = e.target;
              setDatos((actuales) => ({ ...actuales, [clave]: value }));
            }}
          />
          {clave === 'fechaNacimiento' && esMenor && (
            <output className="block rounded-control bg-brand-tinte px-3 py-2 text-sm font-medium text-text-titulo">
              {MENSAJE_AVISO_MENOR}
            </output>
          )}
        </Fragment>
      ))}
      {esMenor ? (
        <AdultoDelMenor
          adulto={adulto}
          errores={errores}
          alCambiar={(campo, valor) => {
            setAdulto((actual) => ({ ...actual, [campo]: valor }));
          }}
        />
      ) : (
        <div className="flex flex-col">
          <Casilla
            etiqueta="Acepto recibir por correo los avisos de mi plan y mis pagos"
            checked={aceptaCorreo}
            error={errores.aceptaCorreo}
            onChange={(e) => {
              setAceptaCorreo(e.target.checked);
            }}
          />
          <Casilla
            etiqueta={`Acepto que ${gimnasio} me escriba por WhatsApp sobre mi plan y mis pagos, y si dejo de venir (opcional)`}
            checked={aceptaWhatsapp}
            onChange={(e) => {
              setAceptaWhatsapp(e.target.checked);
            }}
          />
          <p className="py-2 text-sm text-text-muted">
            Si ya aceptaste avisos, llegarán a este número y correo.
          </p>
        </div>
      )}
      <AlertaFormulario mensaje={general} />
      <Boton type="submit" cargando={enviando} anchoCompleto>
        Enviar
      </Boton>
    </form>
  );
}
