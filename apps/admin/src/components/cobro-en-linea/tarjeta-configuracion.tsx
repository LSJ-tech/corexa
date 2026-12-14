'use client';

import {
  esquemaEstadoCobroEnLinea,
  esquemaUrlConexion,
  formatearFecha,
  hoyEnChile,
  tienePermiso,
  type EstadoCobroEnLinea,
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

function Contenido({
  estado,
  recargar,
}: Readonly<{ estado: EstadoCobroEnLinea; recargar: () => void }>) {
  const { avisar } = useAvisos();
  const [ocupado, setOcupado] = useState(false);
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

function Consulta() {
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/cobro-en-linea/estado', { esquema: esquemaEstadoCobroEnLinea }),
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
