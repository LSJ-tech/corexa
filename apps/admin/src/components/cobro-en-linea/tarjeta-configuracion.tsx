'use client';

import {
  esquemaEstadoCobroAutomatico,
  esquemaEstadoCobroEnLinea,
  esquemaEstadoConfiguracionCobro,
  esquemaUrlConexion,
  formatearFecha,
  hoyEnChile,
  tienePermiso,
  type EstadoConfiguracionCobro,
} from '@corexa/shared';
import { useState } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Casilla } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

/** El interruptor del cobro automático está a la vista (y por lo tanto sirve para apagarlo). */
function interruptorVisible(estado: EstadoConfiguracionCobro): boolean {
  return estado.disponible && estado.conectada && estado.encendido && estado.automatico.incluida;
}

function CuerpoCobro({
  estado,
  recargar,
  ocupado,
  setOcupado,
  alEncenderAutomatico,
  alApagarAutomatico,
}: Readonly<{
  estado: EstadoConfiguracionCobro;
  recargar: () => void;
  ocupado: boolean;
  setOcupado: (ocupado: boolean) => void;
  /** Encender va directo. */
  alEncenderAutomatico: () => void;
  /** Apagar pide confirmar antes (cancela el de todos los socios). */
  alApagarAutomatico: () => void;
}>) {
  const { avisar } = useAvisos();
  const [desconectando, setDesconectando] = useState(false);

  async function conectar() {
    setOcupado(true);
    try {
      const { url } = await pedir('/v1/cobro-en-linea/conexion', {
        metodo: 'POST',
        esquema: esquemaUrlConexion,
      });
      // Salimos del panel a Mercado Pago: vuelve a la página "conectado".
      window.location.assign(url);
    } catch (error) {
      avisar(erroresDeApi(error).general ?? 'No se pudo iniciar la conexión.', 'error');
      setOcupado(false);
    }
  }

  async function cambiarCobro(encendido: boolean) {
    setOcupado(true);
    try {
      await pedir('/v1/cobro-en-linea/encendido', {
        metodo: 'PUT',
        cuerpo: { encendido },
        esquema: esquemaEstadoCobroEnLinea,
      });
      avisar(encendido ? 'El cobro en línea quedó encendido.' : 'El cobro en línea quedó apagado.');
    } catch (error) {
      avisar(erroresDeApi(error).general ?? 'No se pudo cambiar el cobro en línea.', 'error');
    }
    recargar();
    setOcupado(false);
  }

  async function desconectar() {
    setOcupado(true);
    try {
      await pedir('/v1/cobro-en-linea/conexion', { metodo: 'DELETE' });
      avisar('Desconectamos tu cuenta de Mercado Pago.');
    } catch (error) {
      avisar(erroresDeApi(error).general ?? 'No se pudo desconectar.', 'error');
    }
    setDesconectando(false);
    recargar();
    setOcupado(false);
  }

  if (!estado.disponible) {
    return (
      <p className="text-sm text-text-strong">
        {estado.incluida
          ? 'El cobro en línea todavía no está habilitado.'
          : 'Disponible en el plan Pro.'}
      </p>
    );
  }

  if (!estado.conectada) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text-strong">
          Tus socios podrán pagar su mensualidad desde un enlace. El dinero llega directo a tu
          cuenta de Mercado Pago.
        </p>
        <Boton cargando={ocupado} onClick={() => void conectar()} className="sm:self-start">
          Conectar con Mercado Pago
        </Boton>
      </div>
    );
  }

  const desde =
    estado.conectadaEn === null ? null : formatearFecha(hoyEnChile(new Date(estado.conectadaEn)));
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-strong">
        Tu cuenta de Mercado Pago está conectada{desde === null ? '' : ` desde el ${desde}`}.
      </p>
      <Casilla
        role="switch"
        etiqueta="Cobro en línea"
        descripcion={
          estado.encendido
            ? 'Encendido: tus socios pueden pagar desde su enlace.'
            : 'Apagado: tus socios todavía no pueden pagar en línea.'
        }
        checked={estado.encendido}
        disabled={ocupado}
        onChange={(e) => {
          void cambiarCobro(e.target.checked);
        }}
      />
      {interruptorVisible(estado) && (
        <Casilla
          role="switch"
          etiqueta="Cobro automático"
          descripcion={
            estado.automatico.encendido
              ? 'Encendido: tus socios con plan por meses pueden activar el pago automático desde su enlace.'
              : 'Apagado: tus socios no pueden activar el pago automático.'
          }
          checked={estado.automatico.encendido}
          disabled={ocupado}
          onChange={(e) => {
            // Apagarlo cancela el de todos los socios: antes se pide confirmar.
            if (e.target.checked) alEncenderAutomatico();
            else alApagarAutomatico();
          }}
        />
      )}
      <Boton
        variante="secundario"
        disabled={ocupado}
        onClick={() => {
          setDesconectando(true);
        }}
        className="sm:self-start"
      >
        Desconectar
      </Boton>
      <Dialogo
        abierto={desconectando}
        titulo="¿Desconectar Mercado Pago?"
        bloqueado={ocupado}
        alCerrar={() => {
          setDesconectando(false);
        }}
      >
        <p className="mb-6 text-text-strong">
          Tus socios dejarán de poder pagar en línea hasta que vuelvas a conectar tu cuenta. Si hay
          pagos en curso no se puede desconectar: apaga el cobro y vuelve a intentarlo en unas
          horas.
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton
            variante="secundario"
            onClick={() => {
              setDesconectando(false);
            }}
          >
            Cancelar
          </Boton>
          <Boton variante="peligro" cargando={ocupado} onClick={() => void desconectar()}>
            Desconectar
          </Boton>
        </div>
      </Dialogo>
    </div>
  );
}

/** "1 socio…" o "N socios…"; `null` si no hay ninguno. */
function parteDe(cantidad: number, uno: string, varios: string): string | null {
  if (cantidad === 0) return null;
  return cantidad === 1 ? `1 ${uno}` : `${String(cantidad)} ${varios}`;
}

/**
 * Cancelar todos los cobros automáticos cuando el interruptor no sirve para hacerlo: ya no se ve
 * (renovación rechazada, el plan perdió la función, cobro apagado) o se ve pero está apagado. Cuenta
 * también las inscripciones sin terminar: sin cancelarlas no se puede desconectar la cuenta.
 */
function CancelarTodos({
  vivos,
  sinTerminar,
  interruptorALaVista,
  ocupado,
  alPedir,
}: Readonly<{
  vivos: number;
  sinTerminar: number;
  /** El interruptor se ve (apagado): no se dice que ya no está disponible. */
  interruptorALaVista: boolean;
  ocupado: boolean;
  alPedir: () => void;
}>) {
  const partes = [
    parteDe(vivos, 'socio con cobro automático activo', 'socios con cobro automático activo'),
    parteDe(
      sinTerminar,
      'inscripción al cobro automático sin terminar',
      'inscripciones al cobro automático sin terminar',
    ),
  ].filter((parte) => parte !== null);
  const motivo = interruptorALaVista
    ? 'y el interruptor del cobro automático está apagado'
    : 'y el interruptor ya no está disponible';
  return (
    <div className="flex flex-col gap-2 rounded-control border border-borde bg-white p-3">
      <p className="text-sm text-text-strong">
        {`Hay ${partes.join(' y ')}, ${motivo}.`}{' '}
        {vivos + sinTerminar === 1
          ? 'Puedes cancelarlo desde aquí.'
          : 'Puedes cancelarlos todos desde aquí.'}
        {sinTerminar > 0 && ' Mientras existan, no se puede desconectar la cuenta de Mercado Pago.'}
      </p>
      <Boton variante="secundario" disabled={ocupado} onClick={alPedir} className="sm:self-start">
        Cancelar todos los cobros automáticos
      </Boton>
    </div>
  );
}

/** El aviso al cambiar el interruptor: no dice que se dejó de cobrar si Mercado Pago aún no lo sabe. */
function textoAvisoAutomatico(encendido: boolean, llegaAMercadoPago: boolean): string {
  if (encendido) return 'El cobro automático quedó encendido.';
  return llegaAMercadoPago
    ? 'El cobro automático quedó apagado y cancelamos el de tus socios.'
    : 'El cobro automático quedó apagado y cancelado en Corexa. Mercado Pago lo recibirá cuando reconectes tu cuenta; hasta entonces puede seguir cobrando.';
}

function Contenido({
  estado,
  recargar,
}: Readonly<{ estado: EstadoConfiguracionCobro; recargar: () => void }>) {
  const { avisar } = useAvisos();
  const [ocupado, setOcupado] = useState(false);
  const [apagandoAutomatico, setApagandoAutomatico] = useState(false);

  async function cambiarAutomatico(encendido: boolean) {
    setOcupado(true);
    try {
      await pedir('/v1/cobro-en-linea/automatico', {
        metodo: 'PUT',
        cuerpo: { encendido },
        esquema: esquemaEstadoCobroAutomatico,
      });
      avisar(textoAvisoAutomatico(encendido, estado.automatico.llegaAMercadoPago));
    } catch (error) {
      // Los mensajes de la API ya vienen escritos para leerse (por ejemplo, el plan no lo incluye).
      avisar(erroresDeApi(error).general ?? 'No se pudo cambiar el cobro automático.', 'error');
    }
    setApagandoAutomatico(false);
    recargar();
    setOcupado(false);
  }

  // Con cobros en curso y sin interruptor a la vista (la renovación con Mercado Pago falló, el plan
  // perdió la función o se apagó el cobro), el administrador igual tiene que poder cancelarlos.
  // Las inscripciones sin terminar también cuentan: impiden desconectar la cuenta.
  const hayCobros = estado.automatico.vivos + estado.automatico.sinTerminar > 0;
  const sinInterruptor = hayCobros && !(interruptorVisible(estado) && estado.automatico.encendido);

  return (
    <div className="flex flex-col gap-4">
      <CuerpoCobro
        estado={estado}
        recargar={recargar}
        ocupado={ocupado}
        setOcupado={setOcupado}
        alEncenderAutomatico={() => void cambiarAutomatico(true)}
        alApagarAutomatico={() => {
          setApagandoAutomatico(true);
        }}
      />
      {sinInterruptor && (
        <CancelarTodos
          vivos={estado.automatico.vivos}
          sinTerminar={estado.automatico.sinTerminar}
          interruptorALaVista={interruptorVisible(estado)}
          ocupado={ocupado}
          alPedir={() => {
            setApagandoAutomatico(true);
          }}
        />
      )}
      <Dialogo
        abierto={apagandoAutomatico}
        titulo="¿Apagar el cobro automático?"
        bloqueado={ocupado}
        alCerrar={() => {
          setApagandoAutomatico(false);
        }}
      >
        {estado.automatico.llegaAMercadoPago ? (
          <p className="mb-6 text-text-strong">
            Se cancelará el cobro automático de todos tus socios: dejaremos de cobrarles en su
            tarjeta y tendrán que pagar a mano o inscribirse de nuevo cuando lo vuelvas a encender.
            Sus vencimientos no cambian.
          </p>
        ) : (
          <p className="mb-6 text-text-strong">
            Se cancelará el cobro automático de todos tus socios en Corexa, y sus vencimientos no
            cambian. Pero hoy Corexa no puede avisarle a Mercado Pago: tu cuenta está desconectada o
            su renovación fue rechazada. Mercado Pago recibirá la cancelación cuando reconectes tu
            cuenta, y hasta entonces puede seguir cobrándoles. Tus socios también pueden cancelarlo
            dentro de su cuenta de Mercado Pago.
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton
            variante="secundario"
            disabled={ocupado}
            onClick={() => {
              setApagandoAutomatico(false);
            }}
          >
            Volver
          </Boton>
          <Boton
            variante="peligro"
            cargando={ocupado}
            onClick={() => void cambiarAutomatico(false)}
          >
            Sí, apagar y cancelar
          </Boton>
        </div>
      </Dialogo>
    </div>
  );
}

function Consulta() {
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/cobro-en-linea/estado', { esquema: esquemaEstadoConfiguracionCobro }),
    'cobro-en-linea',
  );
  return (
    <>
      {cargando && <Esqueleto filas={2} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && <Contenido estado={datos} recargar={recargar} />}
    </>
  );
}

/** "Cobro en línea" en Configuración. Solo lo ve el administrador del gimnasio, no el soporte. */
export function TarjetaCobroEnLinea() {
  const { usuario } = useSesion();
  if (
    usuario === null ||
    usuario.soporte ||
    !tienePermiso(usuario.rol, 'cobro_en_linea.configurar')
  ) {
    return null;
  }
  return (
    <Tarjeta className="mt-5 max-w-xl">
      <h2 className="mb-3 text-base font-bold">Cobro en línea</h2>
      <Consulta />
    </Tarjeta>
  );
}
