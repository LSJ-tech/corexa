'use client';

import {
  esquemaEstadoCuentaCorexa,
  esquemaListaPagosCorexaPorRevisar,
  esquemaResolverPagoCorexa,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  type EstadoCuentaCorexa,
  type PagoCorexaPorRevisar,
} from '@corexa/shared';
import Link from 'next/link';
import { useId, useState } from 'react';
import {
  DialogoDesconectar,
  irAMercadoPago,
} from '@/components/cobro-en-linea/conexion-mercado-pago';
import { FormularioResolver } from '@/components/cobro-en-linea/formulario-resolver';
import { plural } from '@/components/plataforma/formato';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Casilla } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { CLASE_LISTA } from '@/components/ui/lista';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { ErrorApi, pedir } from '@/lib/api';
import { erroresDeApi, validar } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

/**
 * "Pagos en línea de COREXA" en Planes comerciales: la cuenta de Mercado Pago donde los
 * gimnasios pagan, el interruptor del botón y los pagos que quedaron por revisar.
 */

const RUTA = '/v1/plataforma/pago-corexa';

function CuentaCorexa({
  estado,
  recargar,
}: Readonly<{ estado: EstadoCuentaCorexa; recargar: () => void }>) {
  const { avisar } = useAvisos();
  const [ocupado, setOcupado] = useState(false);
  const [desconectando, setDesconectando] = useState(false);

  async function conectar() {
    setOcupado(true);
    try {
      await irAMercadoPago(`${RUTA}/conexion`);
    } catch (error) {
      avisar(erroresDeApi(error).general ?? 'No se pudo iniciar la conexión.', 'error');
      setOcupado(false);
    }
  }

  async function cambiarEncendido(encendido: boolean) {
    setOcupado(true);
    try {
      await pedir(`${RUTA}/encendido`, {
        metodo: 'PUT',
        cuerpo: { encendido },
        esquema: esquemaEstadoCuentaCorexa,
      });
      avisar(
        encendido
          ? 'Los pagos en línea quedaron encendidos.'
          : 'Los pagos en línea quedaron apagados.',
      );
    } catch (error) {
      avisar(erroresDeApi(error).general ?? 'No se pudo cambiar el interruptor.', 'error');
    }
    recargar();
    setOcupado(false);
  }

  async function desconectar() {
    setOcupado(true);
    try {
      await pedir(`${RUTA}/conexion`, { metodo: 'DELETE' });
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
        El servicio de pagos no está configurado en el servidor, así que todavía no se puede usar.
      </p>
    );
  }

  if (!estado.conectada) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text-strong">
          Conecta tu cuenta de Mercado Pago para que los gimnasios te paguen con un botón.
        </p>
        <Boton cargando={ocupado} onClick={() => void conectar()} className="sm:self-start">
          Conectar con Mercado Pago
        </Boton>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {estado.debeReconectar ? (
        <div className="flex flex-col gap-3 rounded-control bg-estado-moroso-fondo p-3">
          <p role="alert" className="text-sm font-medium text-estado-moroso">
            Mercado Pago retiró la autorización. Vuelve a conectar tu cuenta.
          </p>
          <Boton cargando={ocupado} onClick={() => void conectar()} className="sm:self-start">
            Volver a conectar
          </Boton>
        </div>
      ) : (
        <p className="text-sm text-text-strong">Tu cuenta de Mercado Pago está conectada.</p>
      )}
      <Casilla
        role="switch"
        etiqueta="Pagos en línea"
        descripcion={
          estado.encendido
            ? 'Encendido: los gimnasios ven el botón para pagar en Mi suscripción.'
            : 'Apagado: los gimnasios no ven el botón para pagar.'
        }
        checked={estado.encendido}
        // Sin autorización no se puede encender.
        disabled={ocupado || (estado.debeReconectar && !estado.encendido)}
        onChange={(e) => {
          void cambiarEncendido(e.target.checked);
        }}
      />
      {estado.enCurso > 0 && (
        <p className="text-sm text-text-muted">
          Hay {plural(estado.enCurso, 'pago en curso', 'pagos en curso')}. Mientras no terminen no
          puedes desconectar la cuenta ni cambiarla por otra.
        </p>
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
      <DialogoDesconectar
        abierto={desconectando}
        ocupado={ocupado}
        alCerrar={() => {
          setDesconectando(false);
        }}
        alDesconectar={() => void desconectar()}
      >
        Los gimnasios dejarán de poder pagar en línea hasta que vuelvas a conectar tu cuenta. Si hay
        pagos en curso no se puede desconectar: apaga los pagos y vuelve a intentarlo en unas horas.
      </DialogoDesconectar>
    </div>
  );
}

const conMayuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);

function FilaPago({
  pago,
  alResolver,
}: Readonly<{ pago: PagoCorexaPorRevisar; alResolver: (pago: PagoCorexaPorRevisar) => void }>) {
  const idGimnasio = useId();
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1 break-words">
        <span id={idGimnasio} className="font-semibold text-text-titulo">
          <Link href={`/gimnasios/${pago.gimnasio.id}`} className="hover:underline">
            {pago.gimnasio.nombre}
          </Link>
        </span>
        <span className="cifras text-sm font-medium text-text-strong">
          {formatearPesos(pago.monto)} · {formatearFecha(hoyEnChile(new Date(pago.creadoEn)))}
        </span>
        {pago.numeroOperacion !== null && (
          <span className="text-sm text-text-muted">
            Número de operación: {pago.numeroOperacion}
          </span>
        )}
        {pago.motivo !== null && (
          <span className="text-sm font-medium text-text-titulo">{conMayuscula(pago.motivo)}</span>
        )}
      </div>
      <Boton
        className="shrink-0"
        aria-describedby={idGimnasio}
        onClick={() => {
          alResolver(pago);
        }}
      >
        Marcar como resuelto
      </Boton>
    </li>
  );
}

function PorRevisar() {
  const { avisar } = useAvisos();
  const [resolviendo, setResolviendo] = useState<PagoCorexaPorRevisar | null>(null);
  const [enviando, setEnviando] = useState(false);
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(`${RUTA}/por-revisar`, { esquema: esquemaListaPagosCorexaPorRevisar }),
    'pagos-corexa-por-revisar',
  );

  async function resolver(pago: PagoCorexaPorRevisar, nota: string) {
    setEnviando(true);
    try {
      await pedir(`${RUTA}/cobros/${pago.id}/resolver`, {
        metodo: 'POST',
        // El motivo que se vio: si cambió entre medio, la API no lo resuelve a ciegas.
        cuerpo: { nota, motivo: pago.motivo },
      });
      avisar('Pago marcado como resuelto.');
      setResolviendo(null);
      recargar();
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo guardar.', 'error');
      if (error_ instanceof ErrorApi && error_.estado === 409) {
        setResolviendo(null);
        recargar();
      }
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="mt-5 flex flex-col gap-2">
      <h3 className="text-sm font-bold text-text-titulo">Pagos por revisar</h3>
      {cargando && <Esqueleto filas={1} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && datos.cobros.length === 0 && (
        <p className="text-sm text-text-muted">No hay pagos por revisar.</p>
      )}
      {datos !== null && datos.cobros.length > 0 && (
        <ul className={CLASE_LISTA}>
          {datos.cobros.map((pago) => (
            <FilaPago key={pago.id} pago={pago} alResolver={setResolviendo} />
          ))}
        </ul>
      )}
      <Dialogo
        abierto={resolviendo !== null}
        titulo="Marcar como resuelto"
        alCerrar={() => {
          setResolviendo(null);
        }}
        bloqueado={enviando}
      >
        {resolviendo !== null && (
          <FormularioResolver
            resumen={`${resolviendo.gimnasio.nombre} · ${formatearPesos(resolviendo.monto)}`}
            aviso="Si este pago debe contar, regístralo primero en la página del gimnasio."
            ayuda="Por ejemplo: devolví el dinero en Mercado Pago."
            enviando={enviando}
            validarNota={(nota) =>
              validar(esquemaResolverPagoCorexa, { nota, motivo: resolviendo.motivo })
            }
            alGuardar={(nota) => {
              void resolver(resolviendo, nota);
            }}
            alCancelar={() => {
              setResolviendo(null);
            }}
          />
        )}
      </Dialogo>
    </div>
  );
}

export function PagosCorexa() {
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(`${RUTA}/cuenta`, { esquema: esquemaEstadoCuentaCorexa }),
    'pagos-corexa-cuenta',
  );
  return (
    <Tarjeta className="mt-5">
      <TituloPanel titulo="Pagos en línea de COREXA" />
      <div className="mt-3">
        {cargando && <Esqueleto filas={2} />}
        {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
        {datos !== null && !cargando && <CuentaCorexa estado={datos} recargar={recargar} />}
      </div>
      <PorRevisar />
    </Tarjeta>
  );
}
