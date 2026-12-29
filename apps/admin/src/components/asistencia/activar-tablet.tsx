'use client';

import {
  contenidoActivacion,
  esquemaCodigoActivacion,
  esquemaDispositivo,
  esquemaNuevoDispositivo,
  formatearCodigoActivacion,
  MINUTOS_ACTIVACION,
} from '@corexa/shared';
import { useEffect, useEffectEvent, useState, useSyncExternalStore, type SubmitEvent } from 'react';
import { z } from 'zod';
import { ImagenQr } from '@/components/socios/qr';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar } from '@/lib/formularios';

/** Cada cuánto la ventana pregunta si la tablet ya se activó. */
const PAUSA_CONSULTA_MS = 3000;

export const listaDispositivos = z.object({ dispositivos: z.array(esquemaDispositivo) });

const pedirDispositivos = () =>
  pedir('/v1/asistencia/dispositivos', { esquema: listaDispositivos });

interface Activacion {
  nombre: string;
  codigo: string;
  /** En el reloj de este equipo: si está desajustado, comparar con el del servidor fallaría. */
  venceA: number;
  /** Las tablets que ya estaban: la que aparezca después es la nueva. */
  conocidas: ReadonlySet<string>;
}

const sinCambios = () => () => {};

/** El origen real del panel; vacío en el servidor, para no chocar al hidratar. */
function useOrigen(): string {
  return useSyncExternalStore(
    sinCambios,
    () => window.location.origin,
    () => '',
  );
}

function useSegundosRestantes(venceA: number): number {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const reloj = setInterval(() => {
      setAhora(Date.now());
    }, 1000);
    return () => {
      clearInterval(reloj);
    };
  }, []);
  const restantes = Math.ceil((venceA - ahora) / 1000);
  return Math.min(Math.max(restantes, 0), MINUTOS_ACTIVACION * 60);
}

const minutosYSegundos = (total: number) =>
  `${String(Math.floor(total / 60))}:${String(total % 60).padStart(2, '0')}`;

/** Avisa cuando aparece una tablet nueva. No pregunta vencido el código ni con la página oculta. */
function useTabletNueva(activacion: Activacion, vencido: boolean, alAparecer: () => void) {
  const aparecio = useEffectEvent(alAparecer);
  const { conocidas } = activacion;

  useEffect(() => {
    if (vencido) return;
    let vigente = true;
    let espera: ReturnType<typeof setTimeout>;
    const programar = () => {
      espera = setTimeout(() => void consultar(), PAUSA_CONSULTA_MS);
    };
    async function consultar() {
      // Una consulta que falla no dice nada: se vuelve a preguntar.
      const lista = document.hidden ? null : await pedirDispositivos().catch(() => null);
      if (!vigente) return;
      if (lista?.dispositivos.some((d) => !conocidas.has(d.id)) === true) aparecio();
      else programar();
    }
    programar();
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [conocidas, vencido]);
}

function CodigoVigente({
  activacion,
  ocupado,
  alActivarse,
  alCrearOtro,
  alCerrar,
}: Readonly<{
  activacion: Activacion;
  ocupado: boolean;
  alActivarse: () => void;
  alCrearOtro: () => void;
  alCerrar: () => void;
}>) {
  const restantes = useSegundosRestantes(activacion.venceA);
  const vencido = restantes === 0;
  useTabletNueva(activacion, vencido, alActivarse);

  return (
    <div className="flex flex-col items-center gap-3 text-center">
      {vencido ? (
        <output className="block text-text-strong">El código venció.</output>
      ) : (
        <>
          <ImagenQr
            contenido={contenidoActivacion(activacion.codigo)}
            alt="QR de activación"
            className="w-56 max-w-full"
          />
          <p className="font-mono text-3xl font-bold tracking-widest text-text-titulo">
            {formatearCodigoActivacion(activacion.codigo)}
          </p>
          <p className="text-sm text-text-muted">Vence en {minutosYSegundos(restantes)}</p>
          <p className="text-text-strong">
            Muéstralo a la cámara de la tablet, o escríbelo en ella.
          </p>
        </>
      )}
      <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar}>
          Cerrar
        </Boton>
        {vencido && (
          <Boton cargando={ocupado} onClick={alCrearOtro}>
            Crear otro código
          </Boton>
        )}
      </div>
    </div>
  );
}

/** Lo que una página no puede hacer sola: bloquear los botones del equipo. */
function ComoDejarlaDedicada() {
  return (
    <details className="mt-4 text-sm text-text-strong">
      <summary className="min-h-8 cursor-pointer font-semibold text-text-titulo">
        Cómo dejar la tablet solo para ingresos
      </summary>
      <ul className="mt-2 list-disc space-y-2 pl-5">
        <li>
          <strong>Android:</strong> en los ajustes de seguridad, activa «Fijar aplicación» (según la
          marca, «Fijación de apps» o «Fijar pantalla») y que pida el PIN para salir. Abre «Ingreso»
          y fíjalo.
        </li>
        <li>
          <strong>iPad:</strong> en los ajustes de accesibilidad, activa «Acceso guiado» y ponle un
          código. Abre «Ingreso» y pulsa tres veces el botón.
        </li>
        <li>
          En los dos: déjala enchufada, con un PIN que solo sepa quien administra, y no guardes
          contraseñas en el navegador.
        </li>
      </ul>
    </details>
  );
}

/** Activar otra tablet con un código, sin iniciar sesión en ella. */
export function ActivarTablet({ alCambiar }: Readonly<{ alCambiar: () => void }>) {
  const { avisar } = useAvisos();
  const origen = useOrigen();
  const [nombre, setNombre] = useState('Tablet entrada');
  const [error, setError] = useState<string | undefined>(undefined);
  const [activacion, setActivacion] = useState<Activacion | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function crear() {
    const resultado = validar(esquemaNuevoDispositivo, { nombre });
    setError(resultado.ok ? undefined : resultado.errores.nombre);
    if (!resultado.ok) return;
    setOcupado(true);
    try {
      // La lista se pide antes: después, la tablet nueva ya podría estar en ella.
      const { dispositivos } = await pedirDispositivos();
      const venceA = Date.now() + MINUTOS_ACTIVACION * 60_000;
      const { codigo } = await pedir('/v1/asistencia/dispositivos/codigo', {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: esquemaCodigoActivacion,
      });
      const conocidas = new Set(dispositivos.map((d) => d.id));
      setActivacion({ nombre: resultado.datos.nombre, codigo, venceA, conocidas });
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo crear el código.', 'error');
    } finally {
      setOcupado(false);
    }
  }

  function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    void crear();
  }

  // Al cerrar se recarga la lista: la tablet pudo activarse justo antes.
  function cerrar() {
    setActivacion(null);
    alCambiar();
  }

  return (
    <Tarjeta className="lg:col-span-2">
      <h2 className="mb-2 text-base font-bold">Activar una tablet</h2>
      <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-text-strong">
        <li>
          En la tablet, abre <strong className="break-all">{origen}/tablet</strong> y agrégala a la
          pantalla de inicio. En Android elige «Instalar», no «Crear acceso directo».
        </li>
        <li>Abre el ícono «Ingreso».</li>
        <li>Crea el código y muéstraselo a la cámara.</li>
      </ol>
      <form onSubmit={enviar} className="flex max-w-md flex-col gap-3" noValidate>
        <Entrada
          etiqueta="Nombre de la tablet"
          value={nombre}
          error={error}
          onChange={(e) => {
            setNombre(e.target.value);
          }}
        />
        <Boton type="submit" cargando={ocupado}>
          Crear código
        </Boton>
      </form>
      <ComoDejarlaDedicada />
      <Dialogo
        abierto={activacion !== null}
        titulo={`Activar "${activacion?.nombre ?? ''}"`}
        alCerrar={cerrar}
      >
        {activacion !== null && (
          <CodigoVigente
            key={activacion.codigo}
            activacion={activacion}
            ocupado={ocupado}
            alActivarse={() => {
              avisar(`${activacion.nombre} quedó activada.`);
              cerrar();
            }}
            alCrearOtro={() => void crear()}
            alCerrar={cerrar}
          />
        )}
      </Dialogo>
    </Tarjeta>
  );
}
