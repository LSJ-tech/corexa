'use client';

import {
  esquemaCobrosAutomaticosVivos,
  esquemaDetalleGimnasioPlataforma,
  esquemaGimnasio,
  esquemaPlanComercial,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  type FechaISO,
  type PagoSuscripcion,
} from '@corexa/shared';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { EditarGimnasio, type GimnasioEditado } from '@/components/gimnasios/editar-gimnasio';
import { EntrarComoSoporte } from '@/components/gimnasios/entrar-soporte';
import { AVISO_CORREO } from '@/components/gimnasios/formulario-gimnasio';
import { UsuariosDelGimnasio } from '@/components/gimnasios/usuarios-gimnasio';
import { PasswordTemporal } from '@/components/password-temporal';
import { DialogoConfirmarPro } from '@/components/plataforma/dialogo-confirmar-pro';
import { DialogoMotivo } from '@/components/plataforma/dialogo-motivo';
import { DialogoPago } from '@/components/plataforma/dialogo-pago';
import { DialogoSuscripcion } from '@/components/plataforma/dialogo-suscripcion';
import { EtiquetaSuscripcion } from '@/components/plataforma/etiqueta-suscripcion';
import { haceCuantoInstante, plural, textoCancelacion } from '@/components/plataforma/formato';
import { ListaPuestaEnMarcha } from '@/components/plataforma/puesta-en-marcha';
import {
  TarjetaPagos,
  TarjetaSuscripcion,
  TarjetaUso,
  TarjetaWhatsapp,
} from '@/components/plataforma/tarjetas-detalle';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Icono, TRAZOS } from '@/components/ui/icono';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

type Abierto =
  | 'editar-datos'
  | 'suscripcion'
  | 'pago'
  | 'suspender'
  | 'cancelar'
  | 'reactivar'
  | 'anular'
  | 'confirmar-aviso'
  | 'rechazar-aviso'
  | 'confirmar-pro'
  | 'rechazar-pro'
  | 'acceso'
  | 'eliminar';

const TIPO_COBRO_PRO = {
  diferencia: 'Diferencia por lo que le queda pagado',
  mensualidad: 'Mensualidad del plan Pro',
  sin_cobro: 'Sin pago',
} as const;

const COLOR_ALERTA: Record<string, string> = {
  alta: 'bg-estado-moroso-fondo text-estado-moroso',
  media: 'bg-estado-vencido-fondo text-estado-vencido',
  baja: 'bg-surface text-text-strong',
};

/**
 * Anular un pago que trajo un cambio de plan devuelve el plan de antes: si ese no tiene cobro
 * automático, se cancelan los de los socios. Solo se pregunta cuántos con el diálogo abierto (con él
 * cerrado, `planAlAnular` es `null`). Devuelve lo que hay que agregar a la descripción del diálogo.
 */
function useAvisoCobrosAlAnular(
  id: string,
  planAlAnular: PagoSuscripcion['devuelvePlan'] | null,
): string {
  const anulaCobroAutomatico = planAlAnular?.cobroAutomatico === false;
  const cobrosVivos = useConsulta(
    () =>
      anulaCobroAutomatico
        ? pedir(`/v1/plataforma/gimnasios/${id}/cobros-automaticos`, {
            esquema: esquemaCobrosAutomaticosVivos,
          })
        : Promise.resolve(null),
    `plataforma-${id}-cobros-automaticos-${String(anulaCobroAutomatico)}`,
  );
  if (!planAlAnular || !anulaCobroAutomatico) return '';
  // Mientras se cuenta, o si no se pudo contar, el diálogo igual avisa que se cancelan (sin el número).
  if (cobrosVivos.cargando || cobrosVivos.error !== null) {
    return ` El gimnasio vuelve al plan ${planAlAnular.nombre}, que no incluye el cobro automático: se cancelará el de sus socios.`;
  }
  const vivos = cobrosVivos.datos?.vivos ?? 0;
  if (vivos === 0) return '';
  return ` ${textoCancelacion(vivos)}: el gimnasio vuelve al plan ${planAlAnular.nombre}, que no incluye el cobro automático.`;
}

export default function PaginaDetalleGimnasio() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { avisar } = useAvisos();
  const [abierto, setAbierto] = useState<Abierto | null>(null);
  const [pagoAnulado, setPagoAnulado] = useState<PagoSuscripcion | null>(null);
  const [entrando, setEntrando] = useState(false);
  const [temporal, setTemporal] = useState<{
    email: string;
    password: string;
    avisoCorreo: string;
  } | null>(null);

  const detalle = useConsulta(
    () => pedir(`/v1/plataforma/gimnasios/${id}`, { esquema: esquemaDetalleGimnasioPlataforma }),
    `plataforma-${id}`,
  );
  const planes = useConsulta(
    () =>
      pedir('/v1/plataforma/planes', {
        esquema: z.object({ planes: z.array(esquemaPlanComercial) }),
      }),
    'plataforma-planes',
  );
  const gimnasios = useConsulta(
    () => pedir('/v1/gimnasios', { esquema: z.object({ gimnasios: z.array(esquemaGimnasio) }) }),
    'plataforma-gimnasios',
  );

  const avisoCobros = useAvisoCobrosAlAnular(
    id,
    abierto === 'anular' ? (pagoAnulado?.devuelvePlan ?? null) : null,
  );

  const fila = detalle.datos?.fila;
  useEffect(() => {
    document.title = `${fila?.gimnasio.nombre ?? 'Gimnasio'} · Corexa Gym`;
  }, [fila?.gimnasio.nombre]);

  if (detalle.cargando || detalle.datos === null) {
    return detalle.error === null ? (
      <Esqueleto filas={4} />
    ) : (
      <ErrorCarga mensaje={detalle.error.message} reintentar={detalle.recargar} />
    );
  }

  const { administrador, pagos, referidos, ultimoAviso, whatsapp } = detalle.datos;
  const { gimnasio, suscripcion, uso, pasos, aviso, solicitudPlan } = detalle.datos.fila;
  // El aviso de transferencia ya tiene su propia tarjeta con los botones: no se repite aquí.
  const alertas = detalle.datos.fila.alertas.filter((alerta) => alerta.clave !== 'aviso_pago');
  const hoy: FechaISO = hoyEnChile();
  const cerrar = () => {
    setAbierto(null);
  };

  /** Ejecuta un cambio y refresca; si falla, el diálogo muestra el error. */
  async function accion(ruta: string, texto: string, cuerpo: object = {}) {
    await pedir(`/v1/plataforma/gimnasios/${id}/suscripcion/${ruta}`, {
      metodo: 'POST',
      cuerpo,
    });
    avisar(texto);
    cerrar();
    detalle.recargar();
  }

  async function cambiarAcceso() {
    try {
      await pedir(`/v1/gimnasios/${id}/estado`, {
        metodo: 'PATCH',
        cuerpo: { activo: !gimnasio.activo },
      });
      avisar(
        gimnasio.activo
          ? `${gimnasio.nombre} quedó sin acceso.`
          : `${gimnasio.nombre} tiene acceso.`,
      );
      detalle.recargar();
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo guardar.', 'error');
    } finally {
      cerrar();
    }
  }

  async function eliminar() {
    try {
      await pedir(`/v1/gimnasios/${id}`, { metodo: 'DELETE' });
      avisar(`${gimnasio.nombre} se eliminó.`);
      router.replace('/gimnasios');
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo eliminar.', 'error');
      cerrar();
    }
  }

  function datosGuardados({ gimnasio: g, admin, passwordTemporal, correo }: GimnasioEditado) {
    cerrar();
    avisar(`${g.nombre} se actualizó.`);
    if (admin !== null && passwordTemporal !== null && correo !== null) {
      setTemporal({
        email: admin.email,
        password: passwordTemporal,
        avisoCorreo: AVISO_CORREO[correo],
      });
    }
    detalle.recargar();
  }

  return (
    <>
      <Link
        href="/gimnasios"
        className="mb-3 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-brand-primary hover:underline"
      >
        <Icono trazo={TRAZOS.flecha} className="size-4 rotate-180" />
        Gimnasios
      </Link>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">{gimnasio.nombre}</h1>
            <EtiquetaSuscripcion estado={suscripcion?.estado ?? null} />
            {!gimnasio.activo && (
              <span className="text-sm font-semibold text-text-muted">Acceso cerrado</span>
            )}
          </div>
          <p className="mt-1 text-sm text-text-muted">
            Cliente desde el {formatearFecha(hoyEnChile(new Date(gimnasio.creadoEn)))}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {gimnasio.activo && (
            <Boton
              variante="secundario"
              onClick={() => {
                setEntrando(true);
              }}
            >
              Entrar como soporte
            </Boton>
          )}
          <Boton
            variante="secundario"
            onClick={() => {
              setAbierto('editar-datos');
            }}
          >
            Editar datos
          </Boton>
        </div>
      </div>

      {alertas.length > 0 && (
        <ul className="mb-5 flex flex-col gap-2">
          {alertas.map((alerta) => (
            <li
              key={alerta.clave}
              className={`flex items-start gap-2 rounded-control px-3 py-2 text-sm font-medium ${COLOR_ALERTA[alerta.gravedad] ?? ''}`}
            >
              <Icono trazo={TRAZOS.triangulo} className="mt-0.5 size-4" />
              <span>{alerta.mensaje}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:items-start">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
          {aviso !== null && (
            <Tarjeta className="border-brand-primary bg-brand-tinte">
              <TituloPanel titulo="Avisó que transfirió" />
              <p className="cifras mt-2 text-lg font-bold text-text-titulo">
                {formatearPesos(aviso.monto)} · {plural(aviso.meses, 'mes', 'meses')}
              </p>
              <p className="text-sm text-text-strong">
                Transferencia del {formatearFecha(aviso.fechaPago as FechaISO)}
                {aviso.referencia === null ? '' : ` · operación ${aviso.referencia}`}
              </p>
              <p className="mt-1 text-sm text-text-muted">
                Revisa tu banco: el pago se registra cuando lo confirmas.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Boton
                  onClick={() => {
                    setAbierto('confirmar-aviso');
                  }}
                >
                  Confirmar y registrar pago
                </Boton>
                <Boton
                  variante="secundario"
                  onClick={() => {
                    setAbierto('rechazar-aviso');
                  }}
                >
                  Rechazar
                </Boton>
              </div>
            </Tarjeta>
          )}
          {solicitudPlan !== null && (
            <Tarjeta className="border-brand-primary bg-brand-tinte">
              <TituloPanel titulo="Pidió el plan Pro" />
              <p className="cifras mt-2 text-lg font-bold text-text-titulo">
                {formatearPesos(solicitudPlan.monto)} · {TIPO_COBRO_PRO[solicitudPlan.tipo]}
              </p>
              <p className="text-sm text-text-strong">
                {solicitudPlan.planNombre} · {formatearPesos(solicitudPlan.precioMensual)} al mes
              </p>
              <p className="text-sm text-text-strong">
                {solicitudPlan.fechaPago === null
                  ? 'No lleva transferencia'
                  : `Transferencia del ${formatearFecha(solicitudPlan.fechaPago as FechaISO)}`}
                {solicitudPlan.referencia === null
                  ? ''
                  : ` · operación ${solicitudPlan.referencia}`}
              </p>
              <p className="mt-1 text-sm text-text-muted">
                Pidió el {formatearFecha(hoyEnChile(new Date(solicitudPlan.creadoEn)))}. Revisa tu
                banco: el cambio de plan se hace cuando lo confirmas.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Boton
                  onClick={() => {
                    setAbierto('confirmar-pro');
                  }}
                >
                  Confirmar
                </Boton>
                <Boton
                  variante="secundario"
                  onClick={() => {
                    setAbierto('rechazar-pro');
                  }}
                >
                  Rechazar
                </Boton>
              </div>
            </Tarjeta>
          )}
          <TarjetaSuscripcion
            suscripcion={suscripcion}
            ultimoAviso={ultimoAviso}
            hoy={hoy}
            acciones={{
              alEditar: () => {
                setAbierto('suscripcion');
              },
              alPagar: () => {
                setAbierto('pago');
              },
              alSuspender: () => {
                setAbierto('suspender');
              },
              alReactivar: () => {
                setAbierto('reactivar');
              },
              alCancelar: () => {
                setAbierto('cancelar');
              },
            }}
          />
          <TarjetaPagos
            pagos={pagos}
            alAnular={(pago) => {
              setPagoAnulado(pago);
              setAbierto('anular');
            }}
          />
          <Tarjeta>
            <TituloPanel titulo="Zona delicada" />
            <p className="mt-2 text-sm text-text-strong">
              Cerrar el acceso saca a todos sus usuarios y no borra nada. Eliminar solo se puede si
              no tiene socios ni pagos a COREXA, y no se puede deshacer.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Boton
                variante="secundario"
                onClick={() => {
                  setAbierto('acceso');
                }}
              >
                {gimnasio.activo ? 'Cerrar el acceso' : 'Abrir el acceso'}
              </Boton>
              <Boton
                variante="secundario"
                onClick={() => {
                  setAbierto('eliminar');
                }}
              >
                Eliminar gimnasio
              </Boton>
            </div>
          </Tarjeta>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Tarjeta>
            <TituloPanel titulo="Puesta en marcha" />
            <div className="mt-3">
              <ListaPuestaEnMarcha pasos={pasos} />
            </div>
          </Tarjeta>
          <TarjetaUso uso={uso} hoy={hoy} />
          {whatsapp !== null && <TarjetaWhatsapp whatsapp={whatsapp} />}
          <Tarjeta>
            <TituloPanel titulo="Administrador" />
            {administrador.email === '' ? (
              <p className="mt-2 text-sm text-text-muted">Sin administrador</p>
            ) : (
              <>
                <p className="mt-2 text-sm font-medium text-text-titulo">{administrador.nombre}</p>
                <p className="text-sm text-text-muted">{administrador.email}</p>
                <p className="text-sm text-text-muted">
                  Entró {haceCuantoInstante(administrador.ultimoLogin, hoy, 'nunca')}
                </p>
              </>
            )}
          </Tarjeta>
          <UsuariosDelGimnasio
            gimnasioId={id}
            gimnasioActivo={gimnasio.activo}
            alEliminarDatos={detalle.recargar}
          />
          {referidos.length > 0 && (
            <Tarjeta>
              <TituloPanel titulo="Gimnasios que recomendó" />
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {referidos.map((r) => (
                  <li key={r.id}>
                    <Link
                      href={`/gimnasios/${r.id}`}
                      className="font-medium text-brand-primary hover:underline"
                    >
                      {r.nombre}
                    </Link>
                  </li>
                ))}
              </ul>
            </Tarjeta>
          )}
        </div>
      </div>

      <Dialogo abierto={abierto === 'editar-datos'} titulo="Editar gimnasio" alCerrar={cerrar}>
        {abierto === 'editar-datos' && (
          <EditarGimnasio gimnasioId={id} alGuardar={datosGuardados} alCancelar={cerrar} />
        )}
      </Dialogo>
      <DialogoSuscripcion
        abierto={abierto === 'suscripcion'}
        gimnasio={gimnasio}
        actual={suscripcion}
        planes={planes.datos?.planes ?? []}
        otrosGimnasios={(gimnasios.datos?.gimnasios ?? []).filter((g) => g.id !== id)}
        whatsappConectado={whatsapp?.conectado ?? false}
        alCerrar={cerrar}
        alGuardar={() => {
          avisar('La suscripción se guardó.');
          cerrar();
          detalle.recargar();
          planes.recargar();
        }}
      />
      {suscripcion !== null && (
        <DialogoPago
          abierto={abierto === 'pago'}
          gimnasio={gimnasio}
          suscripcion={suscripcion}
          alCerrar={cerrar}
          alRegistrar={() => {
            avisar('El pago quedó registrado.');
            cerrar();
            detalle.recargar();
          }}
        />
      )}
      {suscripcion !== null && aviso !== null && (
        <DialogoPago
          abierto={abierto === 'confirmar-aviso'}
          gimnasio={gimnasio}
          suscripcion={suscripcion}
          aviso={aviso}
          alCerrar={cerrar}
          alRegistrar={() => {
            avisar('El pago quedó confirmado y registrado.');
            cerrar();
            detalle.recargar();
          }}
        />
      )}
      <DialogoMotivo
        abierto={abierto === 'rechazar-aviso'}
        titulo="¿Rechazar este aviso?"
        descripcion="No se registra ningún pago. El gimnasio verá tu motivo y podrá avisar de nuevo."
        textoBoton="Rechazar"
        alCerrar={cerrar}
        alConfirmar={async (motivo) => {
          if (aviso === null) return;
          await pedir(`/v1/plataforma/gimnasios/${id}/suscripcion/avisos/${aviso.id}/rechazar`, {
            metodo: 'POST',
            cuerpo: { motivo },
          });
          avisar('El aviso quedó rechazado.');
          cerrar();
          detalle.recargar();
        }}
      />
      {solicitudPlan !== null && (
        <DialogoConfirmarPro
          abierto={abierto === 'confirmar-pro'}
          gimnasio={gimnasio}
          solicitud={solicitudPlan}
          alCerrar={cerrar}
          alConfirmar={() => {
            avisar(`${gimnasio.nombre} pasó al plan ${solicitudPlan.planNombre}.`);
            cerrar();
            detalle.recargar();
          }}
        />
      )}
      <DialogoMotivo
        abierto={abierto === 'rechazar-pro'}
        titulo="¿Rechazar este pedido?"
        descripcion="El gimnasio sigue con su plan y no se registra ningún pago. Verá tu motivo y podrá pedir el Pro de nuevo."
        textoBoton="Rechazar"
        alCerrar={cerrar}
        alConfirmar={async (motivo) => {
          if (solicitudPlan === null) return;
          await pedir(
            `/v1/plataforma/gimnasios/${id}/solicitudes-plan/${solicitudPlan.id}/rechazar`,
            { metodo: 'POST', cuerpo: { motivo } },
          );
          avisar('El pedido quedó rechazado.');
          cerrar();
          detalle.recargar();
        }}
      />
      <DialogoMotivo
        abierto={abierto === 'suspender'}
        titulo="¿Suspender este gimnasio?"
        descripcion={`Nadie de ${gimnasio.nombre} podrá entrar y se cerrarán sus sesiones. Sus datos se conservan y puedes reactivarlo cuando quieras.`}
        textoBoton="Suspender"
        alCerrar={cerrar}
        alConfirmar={(motivo) =>
          accion('suspender', 'La suscripción quedó suspendida.', { motivo })
        }
      />
      <DialogoMotivo
        abierto={abierto === 'cancelar'}
        titulo="¿Cancelar la suscripción?"
        descripcion={`${gimnasio.nombre} deja de ser cliente: se cierra su acceso y sus datos se conservan, salvo las cuentas de su equipo, que se borran a los 2 años. Podrás reactivarlo si vuelve.`}
        textoBoton="Cancelar suscripción"
        alCerrar={cerrar}
        alConfirmar={(motivo) => accion('cancelar', 'La suscripción quedó cancelada.', { motivo })}
      />
      <DialogoMotivo
        abierto={abierto === 'anular'}
        titulo="¿Anular este pago?"
        descripcion={`El pago queda marcado como anulado, no se borra, y la suscripción vuelve a su vencimiento anterior. Solo se puede anular el último pago.${avisoCobros}`}
        textoBoton="Anular pago"
        alCerrar={cerrar}
        alConfirmar={async (motivo) => {
          if (pagoAnulado === null) return;
          await pedir(`/v1/plataforma/gimnasios/${id}/suscripcion/pagos/${pagoAnulado.id}/anular`, {
            metodo: 'POST',
            cuerpo: { motivo },
          });
          avisar('El pago quedó anulado.');
          cerrar();
          detalle.recargar();
        }}
      />
      <Dialogo
        abierto={abierto === 'reactivar'}
        titulo="¿Reactivar este gimnasio?"
        alCerrar={cerrar}
      >
        <p className="mb-6 text-text-strong">
          Sus usuarios podrán volver a entrar. Si le falta pagar, el estado seguirá mostrándolo.
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton variante="secundario" onClick={cerrar}>
            Cancelar
          </Boton>
          <Boton
            onClick={() => {
              void accion('reactivar', 'La suscripción quedó reactivada.').catch(
                (error_: unknown) => {
                  avisar(erroresDeApi(error_).general ?? 'No se pudo reactivar.', 'error');
                  cerrar();
                },
              );
            }}
          >
            Reactivar
          </Boton>
        </div>
      </Dialogo>
      <Dialogo
        abierto={abierto === 'acceso'}
        titulo={gimnasio.activo ? '¿Cerrar el acceso?' : '¿Abrir el acceso?'}
        alCerrar={cerrar}
      >
        <p className="mb-6 text-text-strong">
          {gimnasio.activo
            ? `Nadie de ${gimnasio.nombre} podrá entrar y se cerrarán todas sus sesiones. Sus datos se conservan. Esto no cambia el estado de su suscripción.`
            : `Los usuarios de ${gimnasio.nombre} podrán volver a entrar.`}
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton variante="secundario" onClick={cerrar}>
            Cancelar
          </Boton>
          <Boton
            variante={gimnasio.activo ? 'peligro' : 'primario'}
            onClick={() => void cambiarAcceso()}
          >
            {gimnasio.activo ? 'Cerrar el acceso' : 'Abrir el acceso'}
          </Boton>
        </div>
      </Dialogo>
      <Dialogo abierto={abierto === 'eliminar'} titulo="¿Eliminar este gimnasio?" alCerrar={cerrar}>
        <p className="mb-6 text-text-strong">
          Se borrarán {gimnasio.nombre}, su administrador, sus usuarios y sus planes. Solo se puede
          si no tiene socios ni pagos a COREXA. <strong>No se puede deshacer.</strong>
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton variante="secundario" onClick={cerrar}>
            Cancelar
          </Boton>
          <Boton variante="peligro" onClick={() => void eliminar()}>
            Eliminar gimnasio
          </Boton>
        </div>
      </Dialogo>
      <EntrarComoSoporte
        gimnasio={entrando ? gimnasio : null}
        alCerrar={() => {
          setEntrando(false);
        }}
      />
      <PasswordTemporal
        datos={temporal}
        alCerrar={() => {
          setTemporal(null);
        }}
      />
    </>
  );
}
