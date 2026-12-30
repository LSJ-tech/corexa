'use client';

import {
  esquemaInscripcionAutomatica,
  formatearFecha,
  formatearPesos,
  type AutomaticoPagina,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { cadaPeriodo } from '@/lib/cada-periodo';
import { validar } from '@/lib/formularios';
import {
  cancelarAutomatico,
  inscribirAutomatico,
  PagoRechazado,
  TEXTO_SIN_CONEXION,
} from './pagar-api';

type Opcion<T extends AutomaticoPagina['tipo']> = Extract<AutomaticoPagina, { tipo: T }>;

function Titulo({ children }: Readonly<{ children: string }>) {
  return <h2 className="text-base font-bold text-text-titulo">{children}</h2>;
}

const MARCO = 'flex flex-col gap-3 border-t border-borde pt-4';

/**
 * Inscribir la tarjeta: el texto de lo que se va a cobrar, el correo (que solo va a Mercado Pago)
 * y el botón que lleva a inscribirla allá. La tarjeta nunca pasa por Corexa.
 */
function Inscribir({
  codigo,
  opcion,
  alCambiar,
}: Readonly<{ codigo: string; opcion: Opcion<'disponible'>; alCambiar: () => void }>) {
  const [correo, setCorreo] = useState('');
  const [errorCorreo, setErrorCorreo] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function inscribir(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    setError(null);
    const resultado = validar(esquemaInscripcionAutomatica, { correo });
    if (!resultado.ok) {
      setErrorCorreo(resultado.errores.correo ?? 'Escribe tu correo.');
      return;
    }
    setErrorCorreo(undefined);
    setEnviando(true);
    try {
      const url = await inscribirAutomatico(codigo, resultado.datos.correo);
      // Se sale a Mercado Pago: el botón queda ocupado mientras el navegador cambia de página.
      window.location.assign(url);
    } catch (error_) {
      setError(error_ instanceof PagoRechazado ? error_.message : TEXTO_SIN_CONEXION);
      // Ya no está disponible (por ejemplo, otra pestaña lo activó): se vuelve a leer la página.
      if (error_ instanceof PagoRechazado && error_.estado === 409) alCambiar();
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={(e) => void inscribir(e)} className={MARCO} noValidate>
      <Titulo>Cobro automático</Titulo>
      <p className="text-text-strong">
        Se cobrará {formatearPesos(opcion.monto)} {cadaPeriodo(opcion.periodoMeses)} en tu tarjeta,
        a partir del {formatearFecha(opcion.desde)} (tu próximo vencimiento), hasta que lo canceles.
      </p>
      {/* Mercado Pago toma los días hasta el primer cargo como gratis y titula así su pantalla final. */}
      <p className="text-sm text-text-muted">
        Mercado Pago lo mostrará como “prueba gratis” hasta tu primer cobro. Tu plan no cambia.
      </p>
      <Entrada
        etiqueta="Tu correo"
        type="email"
        autoComplete="email"
        inputMode="email"
        maxLength={254}
        value={correo}
        {...(errorCorreo === undefined ? {} : { error: errorCorreo })}
        ayuda="Lo usamos solo para inscribir tu tarjeta en Mercado Pago y avisarte si cambia el monto."
        onChange={(e) => {
          setCorreo(e.target.value);
        }}
      />
      <AlertaFormulario mensaje={error} />
      <Boton type="submit" variante="secundario" anchoCompleto cargando={enviando}>
        Pagar automático cada periodo
      </Boton>
      <p className="text-center text-xs text-text-muted">
        Inscribes tu tarjeta directo en Mercado Pago. Corexa no ve tus datos de pago. Puedes
        cancelarlo cuando quieras desde este mismo enlace.
      </p>
    </form>
  );
}

/** Ya está inscrito: cuándo es el próximo cargo y cómo cancelarlo (pide confirmar). */
function Activo({
  codigo,
  opcion,
  alCancelar,
}: Readonly<{
  codigo: string;
  opcion: Opcion<'activo'>;
  alCancelar: (llegaAMercadoPago: boolean) => void;
}>) {
  const [confirmando, setConfirmando] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancelar() {
    setCancelando(true);
    setError(null);
    try {
      await cancelarAutomatico(codigo);
      setConfirmando(false);
      alCancelar(opcion.llegaAMercadoPago);
    } catch (error_) {
      setError(error_ instanceof PagoRechazado ? error_.message : TEXTO_SIN_CONEXION);
    } finally {
      setCancelando(false);
    }
  }

  const proximo =
    opcion.proximoCargo === null
      ? `${formatearPesos(opcion.monto)} en cada periodo`
      : `próximo cargo ${formatearPesos(opcion.monto)} el ${formatearFecha(opcion.proximoCargo)}`;
  return (
    <div className={MARCO}>
      <Titulo>Cobro automático</Titulo>
      <p className="font-semibold text-text-titulo">Cobro automático activo: {proximo}</p>
      <Boton
        variante="secundario"
        anchoCompleto
        onClick={() => {
          setError(null);
          setConfirmando(true);
        }}
      >
        Cancelar cobro automático
      </Boton>
      <Dialogo
        abierto={confirmando}
        titulo="¿Cancelar el cobro automático?"
        bloqueado={cancelando}
        alCerrar={() => {
          setConfirmando(false);
        }}
      >
        {opcion.llegaAMercadoPago ? (
          <p className="mb-4 text-text-strong">
            Dejaremos de cobrarte en tu tarjeta. Tu vencimiento no cambia: tendrás que pagar a mano
            o activar el cobro automático de nuevo.
          </p>
        ) : (
          <p className="mb-4 text-text-strong">
            Guardaremos tu cancelación, pero hoy no podemos avisarle a Mercado Pago: tu gimnasio
            tiene que volver a conectar su cuenta. Hasta entonces Mercado Pago puede seguir
            cobrándote. Para detenerlo ya, cancela también el pago automático dentro de tu cuenta de
            Mercado Pago. Tu vencimiento no cambia.
          </p>
        )}
        <AlertaFormulario mensaje={error} />
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton
            variante="secundario"
            disabled={cancelando}
            onClick={() => {
              setConfirmando(false);
            }}
          >
            Volver
          </Boton>
          <Boton variante="peligro" cargando={cancelando} onClick={() => void cancelar()}>
            Sí, cancelar
          </Boton>
        </div>
      </Dialogo>
    </div>
  );
}

/**
 * Lo que la página de pago dice del cobro automático. `ponte_al_dia` va bajo el botón de pagar: no
 * puede inscribirse hasta pagar lo atrasado. `null`: el cobro automático no aplica a este socio.
 */
export function CobroAutomaticoSocio({
  codigo,
  automatico,
  alCambiar,
  alCancelar,
}: Readonly<{
  codigo: string;
  automatico: AutomaticoPagina | null;
  /** La página vuelve a leer su estado (algo cambió fuera de ella). */
  alCambiar: () => void;
  /** El socio canceló: la página vuelve a leer su estado y lo avisa (si llegó a Mercado Pago o no). */
  alCancelar: (llegaAMercadoPago: boolean) => void;
}>) {
  if (automatico === null) return null;
  switch (automatico.tipo) {
    case 'disponible':
      return <Inscribir codigo={codigo} opcion={automatico} alCambiar={alCambiar} />;
    case 'activo':
      return <Activo codigo={codigo} opcion={automatico} alCancelar={alCancelar} />;
    case 'ponte_al_dia':
      return (
        <p className="text-center text-sm text-text-strong">
          Ponte al día para activar el cobro automático.
        </p>
      );
  }
}
