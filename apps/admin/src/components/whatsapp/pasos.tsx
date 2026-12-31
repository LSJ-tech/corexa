'use client';

import { esquemaPruebaWhatsapp, type EstadoWhatsapp } from '@corexa/shared';
import { useState, type ReactNode, type SubmitEvent } from 'react';
import { Boton } from '@/components/ui/boton';
import { Casilla, Entrada } from '@/components/ui/campo';
import { validar } from '@/lib/formularios';

/** Los pasos para empezar a avisar por WhatsApp, en orden (diseño 2026-12-25, §4). */

const mensajesAprobados = ({ mensajes }: EstadoWhatsapp) => mensajes.aprobados >= mensajes.total;

const plural = (cantidad: number, uno: string, varios: string) =>
  cantidad === 1 ? `1 ${uno}` : `${String(cantidad)} ${varios}`;

function Paso({
  listo,
  titulo,
  children,
}: Readonly<{ listo: boolean; titulo: string; children?: ReactNode }>) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden="true"
        className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${listo ? 'border-exito bg-exito text-white' : 'border-text-muted'}`}
      >
        {listo ? '✓' : ''}
      </span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <h3 className="text-sm font-semibold text-text-titulo">
          {titulo}
          <span className="sr-only">{listo ? ' (listo)' : ' (pendiente)'}</span>
        </h3>
        {children}
      </div>
    </li>
  );
}

function PasoMensajes({
  estado,
  ocupado,
  alRevisar,
}: Readonly<{ estado: EstadoWhatsapp; ocupado: boolean; alRevisar: () => void }>) {
  const { aprobados, total, rechazados, promocion } = estado.mensajes;
  const listo = mensajesAprobados(estado);
  return (
    <Paso listo={listo} titulo={`Mensajes aprobados por Meta (${aprobados} de ${total})`}>
      {rechazados > 0 && (
        <p className="text-sm text-text-strong">
          Meta rechazó {plural(rechazados, 'mensaje', 'mensajes')}:{' '}
          {rechazados === 1 ? 'ese recordatorio no sale' : 'esos recordatorios no salen'} por
          WhatsApp. Los correos siguen igual.
        </p>
      )}
      {promocion > 0 && (
        <p className="text-sm text-text-strong">
          Meta cobra como promoción {plural(promocion, 'mensaje', 'mensajes')}:{' '}
          {promocion === 1 ? 'no se envía' : 'no se envían'}, para no cobrarte de más. Los correos
          siguen igual.
        </p>
      )}
      {!listo && (
        <>
          <p className="text-sm text-text-muted">
            Meta los revisa antes de poder usarlos. Puede tardar hasta 24 horas.
          </p>
          <Boton variante="secundario" disabled={ocupado} onClick={alRevisar}>
            Revisar mensajes
          </Boton>
        </>
      )}
    </Paso>
  );
}

function textoDePrueba(estado: EstadoWhatsapp, sinRespuesta: boolean): string {
  if (estado.prueba === 'enviada') {
    return sinRespuesta
      ? 'Todavía no llega. Revisa tu celular o envía otra prueba.'
      : 'Esperando que llegue la prueba…';
  }
  if (estado.prueba === 'entregada') {
    return estado.problema === null ? 'La prueba llegó.' : 'Envíate otra prueba.';
  }
  return mensajesAprobados(estado) ? '' : 'Primero Meta tiene que aprobar los mensajes.';
}

function FormularioPrueba({
  ocupado,
  alEnviar,
}: Readonly<{ ocupado: boolean; alEnviar: (celular: string) => void }>) {
  const [celular, setCelular] = useState('');
  const [error, setError] = useState<string>();

  function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaPruebaWhatsapp, { celular });
    setError(resultado.ok ? undefined : resultado.errores.celular);
    if (resultado.ok) alEnviar(resultado.datos.celular);
  }

  return (
    <form onSubmit={enviar} className="flex w-full flex-col items-start gap-3" noValidate>
      <div className="w-full">
        <Entrada
          etiqueta="Tu celular"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          ayuda="Te llegará un aviso de ejemplo. No guardamos este número."
          value={celular}
          error={error}
          onChange={(e) => {
            setCelular(e.target.value);
          }}
        />
      </div>
      <Boton type="submit" variante="secundario" disabled={ocupado}>
        Enviarme una prueba
      </Boton>
    </form>
  );
}

function PasoPrueba({
  estado,
  sinRespuesta,
  ocupado,
  alEnviar,
}: Readonly<{
  estado: EstadoWhatsapp;
  sinRespuesta: boolean;
  ocupado: boolean;
  alEnviar: (celular: string) => void;
}>) {
  const conProblema = estado.problema !== null;
  const entregada = estado.prueba === 'entregada';
  // Con un problema, una prueba que llegue es la forma de resolverlo.
  const conFormulario = conProblema || (!entregada && mensajesAprobados(estado));
  return (
    <Paso listo={entregada && !conProblema} titulo="Mensaje de prueba">
      <p aria-live="polite" className="text-sm text-text-strong">
        {textoDePrueba(estado, sinRespuesta)}
      </p>
      {conFormulario && <FormularioPrueba ocupado={ocupado} alEnviar={alEnviar} />}
    </Paso>
  );
}

/** Por qué no se puede encender todavía; `null` si se puede. */
function loQueFalta(estado: EstadoWhatsapp): string | null {
  if (estado.problema !== null) return 'Primero resuelve el problema de tu cuenta.';
  if (!mensajesAprobados(estado)) return 'Faltan mensajes aprobados.';
  return estado.prueba === 'entregada' ? null : 'Falta la prueba.';
}

function descripcionEncendida(estado: EstadoWhatsapp, falta: string | null): string {
  if (!estado.encendida) {
    return `Apagados: tus avisos salen solo por correo. ${falta ?? 'Al encender no se manda nada atrasado.'}`;
  }
  return estado.problema === null
    ? 'Encendidos: tus socios reciben también los recordatorios desde tu número.'
    : 'Encendidos, pero mientras haya un problema no salen. Los correos siguen igual.';
}

function PasoEncender({
  estado,
  ocupado,
  alCambiar,
}: Readonly<{
  estado: EstadoWhatsapp;
  ocupado: boolean;
  alCambiar: (encendida: boolean) => void;
}>) {
  const falta = loQueFalta(estado);
  return (
    <Paso listo={estado.encendida} titulo="Encender los avisos">
      <Casilla
        role="switch"
        etiqueta="Avisos por WhatsApp"
        descripcion={descripcionEncendida(estado, falta)}
        checked={estado.encendida}
        // Apagar se puede siempre.
        disabled={ocupado || (!estado.encendida && falta !== null)}
        onChange={(e) => {
          alCambiar(e.target.checked);
        }}
      />
    </Paso>
  );
}

export function PasosWhatsapp({
  estado,
  sinRespuesta,
  ocupado,
  alRevisar,
  alProbar,
  alCambiarEncendida,
}: Readonly<{
  estado: EstadoWhatsapp;
  sinRespuesta: boolean;
  ocupado: boolean;
  alRevisar: () => void;
  alProbar: (celular: string) => void;
  alCambiarEncendida: (encendida: boolean) => void;
}>) {
  return (
    <ol className="flex flex-col gap-5">
      <Paso listo titulo="Número conectado">
        <p className="cifras text-sm text-text-strong">{estado.numero}</p>
      </Paso>
      <PasoMensajes estado={estado} ocupado={ocupado} alRevisar={alRevisar} />
      <PasoPrueba
        estado={estado}
        sinRespuesta={sinRespuesta}
        ocupado={ocupado}
        alEnviar={alProbar}
      />
      <PasoEncender estado={estado} ocupado={ocupado} alCambiar={alCambiarEncendida} />
    </ol>
  );
}
