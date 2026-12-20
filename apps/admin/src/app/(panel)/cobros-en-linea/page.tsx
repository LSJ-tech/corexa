'use client';

import {
  ESTADOS_COBRO_CONSULTABLES,
  esquemaListaCobros,
  esquemaResolverCobro,
  esquemaRespuestaCobro,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  MOTIVOS_COBRO,
  type CobroEnLinea,
  type EstadoCobro,
  type MotivoCobro,
} from '@corexa/shared';
import Link from 'next/link';
import { useEffect, useId, useState, type SubmitEvent } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { AreaTexto } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { CLASE_LISTA } from '@/components/ui/lista';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { ErrorApi, pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

const ESTADOS: Record<EstadoCobro, { texto: string; clases: string }> = {
  creado: { texto: 'Sin pagar todavía', clases: 'bg-estado-neutro-fondo text-estado-neutro' },
  aplicado: { texto: 'Pagado y registrado', clases: 'bg-estado-al-dia-fondo text-estado-al-dia' },
  rechazado: { texto: 'Pago rechazado', clases: 'bg-estado-vencido-fondo text-estado-vencido' },
  vencido: { texto: 'No se pagó', clases: 'bg-estado-neutro-fondo text-estado-neutro' },
  por_revisar: { texto: 'Por revisar', clases: 'bg-estado-moroso-fondo text-estado-moroso' },
  resuelto: { texto: 'Resuelto', clases: 'bg-estado-neutro-fondo text-estado-neutro' },
};

const QUE_HACER =
  'Devuelve el dinero en Mercado Pago o registra el pago a mano, y marca como resuelto.';
const ANULAR_A_MANO =
  'El pago en Corexa no se anula solo: el administrador puede anularlo desde la ficha del socio. ' +
  'Después marca como resuelto.';

/** Cada motivo en palabras simples, y qué hacer mientras está por revisar. */
const MOTIVOS: Record<MotivoCobro, { titulo: string; ayuda: string }> = {
  [MOTIVOS_COBRO.monto]: {
    titulo: 'El monto pagado no coincide con el cobro',
    ayuda: `El pago no se registró. ${QUE_HACER}`,
  },
  [MOTIVOS_COBRO.moneda]: {
    titulo: 'El pago no llegó en pesos chilenos',
    ayuda: `El pago no se registró. ${QUE_HACER}`,
  },
  [MOTIVOS_COBRO.cuenta]: {
    titulo: 'La plata llegó a otra cuenta de Mercado Pago',
    ayuda:
      'El pago no se registró. Confirma en qué cuenta quedó el dinero; después devuélvelo o ' +
      'registra el pago a mano, y marca como resuelto.',
  },
  [MOTIVOS_COBRO.cambio]: {
    titulo: 'Ya cambió el vencimiento',
    ayuda: `El socio pagó en línea después de que su plan cambió o se pagó en recepción. ${QUE_HACER}`,
  },
  [MOTIVOS_COBRO.repetido]: {
    titulo: 'El socio pagó dos veces',
    ayuda:
      'El número de operación que se muestra es el del pago que YA quedó registrado: ese no lo ' +
      'devuelvas. Busca el otro pago en Mercado Pago, devuélvelo y después marca como resuelto.',
  },
  [MOTIVOS_COBRO.devuelto]: {
    titulo: 'Se devolvió el dinero en Mercado Pago',
    ayuda: ANULAR_A_MANO,
  },
  [MOTIVOS_COBRO.contracargo]: {
    titulo: 'El socio desconoció el pago ante su banco',
    ayuda: `Mercado Pago puede retener ese dinero. ${ANULAR_A_MANO}`,
  },
  [MOTIVOS_COBRO.montoNoCorresponde]: {
    titulo: 'El cobro automático no coincide con lo que correspondía',
    ayuda: `El cargo no se registró. ${QUE_HACER}`,
  },
  [MOTIVOS_COBRO.suscripcionCancelada]: {
    titulo: 'Llegó un cargo de un cobro automático ya cancelado',
    ayuda: `El cargo no se registró. ${QUE_HACER}`,
  },
  [MOTIVOS_COBRO.fueraDeFecha]: {
    titulo: 'El cobro automático llegó fuera de fecha',
    ayuda: `El cargo no se registró. ${QUE_HACER}`,
  },
  [MOTIVOS_COBRO.debeVarios]: {
    titulo: 'El socio debe más de un periodo',
    ayuda: `El cargo no se registró. ${QUE_HACER}`,
  },
  [MOTIVOS_COBRO.cargoRepetido]: {
    titulo: 'Mercado Pago cobró dos veces el mismo periodo',
    ayuda:
      'El primer cargo de este periodo ya quedó registrado y el vencimiento no se movió de nuevo. ' +
      'El número de operación que se muestra es el del cargo repetido, que no se registró: ' +
      'devuélvelo en Mercado Pago y marca como resuelto.',
  },
};

const esMotivoFijo = (motivo: string): motivo is MotivoCobro => Object.hasOwn(MOTIVOS, motivo);

/** Los motivos que no son fijos ya vienen escritos para leerse (por qué no se pudo registrar). */
function explicar(motivo: string): { titulo: string; ayuda: string } {
  return esMotivoFijo(motivo)
    ? MOTIVOS[motivo]
    : { titulo: motivo, ayuda: `El pago no se registró. ${QUE_HACER}` };
}

const fechaDe = (iso: string) => formatearFecha(hoyEnChile(new Date(iso)));

const nombreDe = (cobro: CobroEnLinea) => `${cobro.socio.nombre} ${cobro.socio.apellido}`;

function FilaCobro({
  cobro,
  ocupado,
  alRevisar,
  alResolver,
}: Readonly<{
  cobro: CobroEnLinea;
  ocupado: boolean;
  alRevisar: (cobro: CobroEnLinea) => void;
  alResolver: (cobro: CobroEnLinea) => void;
}>) {
  const idSocio = useId();
  const estado = ESTADOS[cobro.estado];
  const motivo = cobro.motivo === null ? null : explicar(cobro.motivo);
  const porRevisar = cobro.estado === 'por_revisar';
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span id={idSocio} className="font-semibold text-text-titulo">
            {cobro.socio.eliminado ? (
              nombreDe(cobro)
            ) : (
              <Link href={`/socios/${cobro.socio.id}`} className="hover:underline">
                {nombreDe(cobro)}
              </Link>
            )}
          </span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${estado.clases}`}
          >
            {estado.texto}
          </span>
          {cobro.automatico && (
            <span className="rounded-full border border-borde bg-surface px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap text-text-strong">
              Automático
            </span>
          )}
        </span>
        <span className="cifras text-sm font-medium text-text-strong">
          {formatearPesos(cobro.monto)}
          {cobro.periodos > 1 && ` · ${String(cobro.periodos)} meses`} · {fechaDe(cobro.creadoEn)}
        </span>
        {cobro.numeroOperacion !== null && (
          <span className="text-sm text-text-muted">
            Número de operación: {cobro.numeroOperacion}
          </span>
        )}
        {motivo !== null && (
          <span className="text-sm font-medium text-text-titulo">{motivo.titulo}</span>
        )}
        {motivo !== null && porRevisar && (
          <span className="max-w-2xl text-sm text-text-muted">{motivo.ayuda}</span>
        )}
        {cobro.resueltoEn !== null && (
          <span className="text-sm text-text-muted">
            Resuelto{cobro.resueltoPor !== null && ` por ${cobro.resueltoPor}`} el{' '}
            {fechaDe(cobro.resueltoEn)}
          </span>
        )}
        {cobro.nota !== null && (
          <span className="text-sm text-text-strong">Nota: {cobro.nota}</span>
        )}
      </div>
      {porRevisar && (
        <Boton
          className="shrink-0"
          aria-describedby={idSocio}
          onClick={() => {
            alResolver(cobro);
          }}
        >
          Marcar como resuelto
        </Boton>
      )}
      {ESTADOS_COBRO_CONSULTABLES.includes(cobro.estado) && (
        <Boton
          variante="secundario"
          className="shrink-0"
          aria-describedby={idSocio}
          cargando={ocupado}
          onClick={() => {
            alRevisar(cobro);
          }}
        >
          Revisar ahora
        </Boton>
      )}
    </li>
  );
}

function FormularioResolver({
  cobro,
  enviando,
  alGuardar,
  alCancelar,
}: Readonly<{
  cobro: CobroEnLinea;
  enviando: boolean;
  alGuardar: (nota: string) => void;
  alCancelar: () => void;
}>) {
  const [nota, setNota] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});

  function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaResolverCobro, { nota });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    alGuardar(resultado.datos.nota);
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4" noValidate>
      <p className="text-text-strong">
        {nombreDe(cobro)} · {formatearPesos(cobro.monto)}
      </p>
      <AreaTexto
        etiqueta="Qué hiciste"
        ayuda={
          cobro.socio.eliminado
            ? 'Los datos de este socio se eliminaron, así que la nota no se guardará.'
            : 'Por ejemplo: devolví el dinero en Mercado Pago.'
        }
        maxLength={300}
        value={nota}
        error={errores.nota}
        onChange={(e) => {
          setNota(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" disabled={enviando} onClick={alCancelar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={enviando}>
          Marcar como resuelto
        </Boton>
      </div>
    </form>
  );
}

export default function PaginaCobrosEnLinea() {
  const { avisar } = useAvisos();
  const [revisando, setRevisando] = useState<string | null>(null);
  const [resolviendo, setResolviendo] = useState<CobroEnLinea | null>(null);
  const [enviando, setEnviando] = useState(false);
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/cobro-en-linea/cobros', { esquema: esquemaListaCobros }),
    'cobros-en-linea',
  );

  useEffect(() => {
    document.title = 'Cobros en línea · Corexa Gym';
  }, []);

  async function revisar(cobro: CobroEnLinea) {
    setRevisando(cobro.id);
    try {
      const respuesta = await pedir(`/v1/cobro-en-linea/cobros/${cobro.id}/revisar`, {
        metodo: 'POST',
        esquema: esquemaRespuestaCobro,
      });
      const { estado } = respuesta.cobro;
      if (estado === cobro.estado) {
        avisar('No hay novedades en Mercado Pago.');
      } else {
        avisar(`El cobro quedó así: ${ESTADOS[estado].texto}.`);
        recargar();
      }
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo revisar el cobro.', 'error');
    } finally {
      setRevisando(null);
    }
  }

  async function resolver(cobro: CobroEnLinea, nota: string) {
    setEnviando(true);
    try {
      await pedir(`/v1/cobro-en-linea/cobros/${cobro.id}/resolver`, {
        metodo: 'POST',
        cuerpo: { nota },
        esquema: esquemaRespuestaCobro,
      });
      avisar('Cobro marcado como resuelto.');
      setResolviendo(null);
      recargar();
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo guardar.', 'error');
      // Otra persona lo resolvió antes: se vuelve a leer para mostrar cómo quedó.
      if (error_ instanceof ErrorApi && error_.estado === 409) {
        setResolviendo(null);
        recargar();
      }
    } finally {
      setEnviando(false);
    }
  }

  const cobros = datos?.cobros ?? [];
  const grupos = [
    { titulo: 'Por revisar', cobros: cobros.filter((c) => c.estado === 'por_revisar') },
    { titulo: 'Últimos 30 días', cobros: cobros.filter((c) => c.estado !== 'por_revisar') },
  ].filter((grupo) => grupo.cobros.length > 0);

  return (
    <>
      <EncabezadoPagina
        titulo="Cobros en línea"
        descripcion="Lo que tus socios pagan desde su enlace. Aquí aparece lo que no se pudo registrar solo."
      />

      {cargando && <Esqueleto filas={3} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && grupos.length === 0 && (
        <EstadoVacio
          titulo="No hay cobros en línea para mostrar"
          descripcion="Cuando un socio pague desde su enlace, aparecerá aquí."
        />
      )}
      <div className="flex flex-col gap-6">
        {grupos.map((grupo) => (
          <section key={grupo.titulo} className="flex flex-col gap-2">
            <h2 className="text-base font-bold">{grupo.titulo}</h2>
            <ul className={CLASE_LISTA}>
              {grupo.cobros.map((cobro) => (
                <FilaCobro
                  key={cobro.id}
                  cobro={cobro}
                  ocupado={revisando === cobro.id}
                  alRevisar={(c) => {
                    void revisar(c);
                  }}
                  alResolver={setResolviendo}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>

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
            cobro={resolviendo}
            enviando={enviando}
            alGuardar={(nota) => {
              void resolver(resolviendo, nota);
            }}
            alCancelar={() => {
              setResolviendo(null);
            }}
          />
        )}
      </Dialogo>
    </>
  );
}
