'use client';

import {
  esquemaEstadoWhatsapp,
  esquemaUrlConexion,
  TEXTO_PROBLEMA_WHATSAPP,
  tienePermiso,
  type EstadoWhatsapp,
} from '@corexa/shared';
import { useState } from 'react';
import { DialogoDesconectar } from '@/components/cobro-en-linea/conexion-mercado-pago';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { AlertaFormulario, ErrorCarga } from '@/components/ui/estados';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';
import { EnlacePrecios, ExplicacionWhatsapp } from './explicacion';
import { PasosWhatsapp } from './pasos';
import { useEstadoWhatsapp, useSeguirPrueba } from './usar-estado';

type Fijar = (estado: EstadoWhatsapp) => void;

/** Lo que puede hacer el administrador, con un envío a la vez y el error de la API a la vista. */
function useAcciones(fijar: Fijar, releer: () => Promise<void>) {
  const { avisar } = useAvisos();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ronda, setRonda] = useState(0);

  async function hacer(accion: () => Promise<void>, exito?: string): Promise<void> {
    setOcupado(true);
    setError(null);
    try {
      await accion();
      if (exito !== undefined) avisar(exito);
    } catch (error_) {
      const { campos, general } = erroresDeApi(error_);
      setError(campos.celular ?? general);
      // Aun con error algo pudo cambiar (por ejemplo, Meta no respondió a la prueba).
      await releer().catch(() => {
        // Ya se muestra el error de la acción.
      });
    }
    setOcupado(false);
  }

  const pedirEstado = async (ruta: string, metodo: 'POST' | 'PUT', cuerpo?: unknown) => {
    fijar(await pedir(ruta, { metodo, cuerpo, esquema: esquemaEstadoWhatsapp }));
  };

  return {
    ocupado,
    error,
    ronda,
    conectar: () =>
      hacer(async () => {
        const { url } = await pedir('/v1/whatsapp/conexion', {
          metodo: 'POST',
          esquema: esquemaUrlConexion,
        });
        globalThis.location.assign(url);
      }),
    revisar: () =>
      hacer(
        () => pedirEstado('/v1/whatsapp/mensajes/revisar', 'POST'),
        'Revisamos tus mensajes en Meta.',
      ),
    probar: (celular: string) =>
      hacer(async () => {
        setRonda((actual) => actual + 1);
        await pedirEstado('/v1/whatsapp/prueba', 'POST', { celular });
      }, 'Enviamos la prueba.'),
    cambiarEncendida: (encendida: boolean) =>
      hacer(
        () => pedirEstado('/v1/whatsapp/encendida', 'PUT', { encendida }),
        encendida
          ? 'Los avisos por WhatsApp quedaron encendidos.'
          : 'Los avisos por WhatsApp quedaron apagados.',
      ),
    desconectar: () =>
      hacer(async () => {
        await pedir('/v1/whatsapp/conexion', { metodo: 'DELETE' });
        await releer();
      }, 'Desconectamos tu número de WhatsApp.'),
  };
}

type Acciones = ReturnType<typeof useAcciones>;

function BotonDesconectar({ acciones }: Readonly<{ acciones: Acciones }>) {
  const [confirmando, setConfirmando] = useState(false);
  const cerrar = () => {
    setConfirmando(false);
  };
  return (
    <>
      <Boton
        variante="secundario"
        disabled={acciones.ocupado}
        onClick={() => {
          setConfirmando(true);
        }}
        className="sm:self-start"
      >
        Desconectar
      </Boton>
      <DialogoDesconectar
        titulo="¿Desconectar WhatsApp?"
        abierto={confirmando}
        ocupado={acciones.ocupado}
        alCerrar={cerrar}
        alDesconectar={() => void acciones.desconectar().then(cerrar)}
      >
        Los recordatorios por WhatsApp dejarán de salir y Corexa borrará la conexión con tu número.
        Los avisos por correo siguen igual. Para volver a usarlo tendrás que conectarlo otra vez.
      </DialogoDesconectar>
    </>
  );
}

/** Sin el servicio o sin el plan: se dice por qué y, si hay un número, se puede desconectar. */
function SinUso({ estado, acciones }: Readonly<{ estado: EstadoWhatsapp; acciones: Acciones }>) {
  return (
    <>
      <p className="text-sm text-text-strong">
        {estado.disponible
          ? 'Disponible en el plan Pro'
          : 'Los recordatorios por WhatsApp no están disponibles por ahora: tus avisos salen por correo.'}
      </p>
      {estado.conectada && (
        <>
          <p className="cifras text-sm text-text-strong">Número conectado: {estado.numero}</p>
          <BotonDesconectar acciones={acciones} />
        </>
      )}
    </>
  );
}

function BotonConectar({ acciones, texto }: Readonly<{ acciones: Acciones; texto: string }>) {
  return (
    <Boton
      cargando={acciones.ocupado}
      onClick={() => void acciones.conectar()}
      className="sm:self-start"
    >
      {texto}
    </Boton>
  );
}

function Conectado({
  estado,
  sinRespuesta,
  acciones,
}: Readonly<{ estado: EstadoWhatsapp; sinRespuesta: boolean; acciones: Acciones }>) {
  const { entregados, noLlegaron } = estado.mes;
  return (
    <>
      {estado.problema !== null && (
        <>
          <p
            role="alert"
            className="rounded-control bg-estado-moroso-fondo px-3 py-2 text-sm font-medium text-estado-moroso"
          >
            {TEXTO_PROBLEMA_WHATSAPP[estado.problema]}
          </p>
          {estado.problema === 'clave' ? (
            <BotonConectar acciones={acciones} texto="Volver a conectar" />
          ) : (
            <p className="text-sm text-text-strong">
              Cuando lo arregles, envíate otra prueba: si llega, se quita este aviso.
            </p>
          )}
        </>
      )}
      <PasosWhatsapp
        estado={estado}
        sinRespuesta={sinRespuesta}
        ocupado={acciones.ocupado}
        alRevisar={() => void acciones.revisar()}
        alProbar={(celular) => void acciones.probar(celular)}
        alCambiarEncendida={(encendida) => void acciones.cambiarEncendida(encendida)}
      />
      <p className="border-t border-borde pt-3 text-sm text-text-strong">
        Este mes: {entregados} {entregados === 1 ? 'entregado' : 'entregados'} · {noLlegaron}{' '}
        {noLlegaron === 1 ? 'no llegó' : 'no llegaron'}. <EnlacePrecios />
      </p>
      <BotonDesconectar acciones={acciones} />
    </>
  );
}

function Cuerpo({
  estado,
  sinRespuesta,
  acciones,
}: Readonly<{ estado: EstadoWhatsapp; sinRespuesta: boolean; acciones: Acciones }>) {
  if (!estado.disponible || !estado.incluida) {
    return <SinUso estado={estado} acciones={acciones} />;
  }
  if (!estado.conectada) {
    return (
      <>
        <ExplicacionWhatsapp />
        <BotonConectar acciones={acciones} texto="Conectar WhatsApp" />
      </>
    );
  }
  return <Conectado estado={estado} sinRespuesta={sinRespuesta} acciones={acciones} />;
}

function textoDeProblema(estado: EstadoWhatsapp): string | null {
  return estado.problema === null ? null : TEXTO_PROBLEMA_WHATSAPP[estado.problema];
}

function Contenido() {
  const { estado, error, reintentar, fijar, releer } = useEstadoWhatsapp();
  const acciones = useAcciones(fijar, releer);
  const sinRespuesta = useSeguirPrueba(estado?.prueba === 'enviada', acciones.ronda, releer);

  // Con el servicio apagado nadie ve la tarjeta, ni siquiera mientras carga.
  if (estado === null && error === null) return null;
  // Panel publicado antes que la API: esa dirección todavía no existe.
  if (estado === null && error?.estado === 404) return null;
  if (estado !== null && !estado.disponible && !estado.conectada) return null;

  return (
    <Tarjeta className="mt-5 max-w-xl">
      <div className="flex flex-col gap-4">
        <TituloPanel titulo="WhatsApp del gimnasio">
          {estado?.conectada === true && (
            <span className="text-sm font-semibold text-exito">Conectado</span>
          )}
        </TituloPanel>
        {estado === null ? (
          <ErrorCarga mensaje={error?.message ?? ''} reintentar={reintentar} />
        ) : (
          <>
            {/* El problema de la cuenta ya se muestra abajo: no se repite como error. */}
            {acciones.error !== textoDeProblema(estado) && (
              <AlertaFormulario mensaje={acciones.error} />
            )}
            <Cuerpo estado={estado} sinRespuesta={sinRespuesta} acciones={acciones} />
          </>
        )}
      </div>
    </Tarjeta>
  );
}

/** "WhatsApp del gimnasio" en Configuración. Solo lo ve el administrador, no el soporte. */
export function TarjetaWhatsapp() {
  const { usuario } = useSesion();
  if (usuario === null || usuario.soporte || !tienePermiso(usuario.rol, 'whatsapp.configurar')) {
    return null;
  }
  return <Contenido />;
}
