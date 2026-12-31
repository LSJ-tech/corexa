'use client';

import {
  esquemaAjustarVencimiento,
  esquemaCongelar,
  esquemaSocioDetalle,
  formatearFecha,
  formatearPesos,
  mesesSinPagar,
  parsearFechaISO,
  previsionDeAjuste,
  type AjustePedido,
  type FechaISO,
  type PrevisionDeAjuste,
} from '@corexa/shared';
import { useId, useState, type ReactNode, type SubmitEvent } from 'react';
import { z } from 'zod';
import {
  AvisosDeAjuste,
  BotonesDeVentana,
  comoAjustable,
  diaYMes,
  guardarAjuste,
  textoDePeriodos,
  textoDeQuedara,
  useConfiguracionDeCobranza,
  useEnvio,
  type PropsVentana,
  type Tramo,
} from '@/components/socios/ajuste-comun';
import { useAvisos } from '@/components/ui/avisos';
import { Casilla, Entrada } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { validar, type ErroresCampos } from '@/lib/formularios';
import { AVISO_PEDIDO, pedirAprobacion } from '@/lib/pedir-aprobacion';
import { useHoy } from '@/lib/usar-hoy';

const respuesta = z.object({ socio: esquemaSocioDetalle });

type Opcion = 'no_cobrar' | 'congelar';
type SinCobrar = Extract<AjustePedido, { tipo: 'meses' | 'dias' }>;

/** Lo que no se cobraría: los meses marcados o, en un plan por días, el tramo escrito. */
function pedidoSinCobrar(
  porMeses: boolean,
  marcados: number,
  desde: string,
  hasta: string,
): SinCobrar | null {
  if (porMeses) return { tipo: 'meses', meses: marcados };
  const inicio = parsearFechaISO(desde);
  const fin = parsearFechaISO(hasta);
  return inicio === null || fin === null ? null : { tipo: 'dias', desde: inicio, hasta: fin };
}

/** Se marcan desde el más antiguo: marcar uno marca los anteriores. */
function MesesSinPagar({
  meses,
  marcados,
  error,
  alMarcar,
}: Readonly<{
  meses: Tramo[];
  marcados: number;
  error: string | undefined;
  alMarcar: (cantidad: number) => void;
}>) {
  return (
    <fieldset className="ml-6 flex flex-col">
      <legend className="sr-only">Meses que no se cobran</legend>
      {meses.map((mes, i) => (
        <Casilla
          key={mes.desde}
          etiqueta={`${diaYMes(mes.desde)} al ${diaYMes(mes.hasta)}`}
          checked={i < marcados}
          onChange={(e) => {
            alMarcar(e.target.checked ? i + 1 : i);
          }}
        />
      ))}
      {error !== undefined && <p className="text-sm font-medium text-error">{error}</p>}
    </fieldset>
  );
}

function DiasSinCobrar({
  desde,
  hasta,
  minimo,
  hoy,
  errores,
  alCambiarDesde,
  alCambiarHasta,
}: Readonly<{
  desde: string;
  hasta: string;
  minimo: string;
  hoy: FechaISO;
  errores: ErroresCampos;
  alCambiarDesde: (valor: string) => void;
  alCambiarHasta: (valor: string) => void;
}>) {
  return (
    <div className="ml-6 grid gap-3 sm:grid-cols-2">
      <Entrada
        etiqueta="Desde"
        type="date"
        value={desde}
        min={minimo}
        max={hoy}
        error={errores.desde}
        onChange={(e) => {
          alCambiarDesde(e.target.value);
        }}
      />
      <Entrada
        etiqueta="Hasta"
        type="date"
        value={hasta}
        min={minimo}
        max={hoy}
        error={errores.hasta}
        onChange={(e) => {
          alCambiarHasta(e.target.value);
        }}
      />
    </div>
  );
}

function OpcionRadio({
  nombre,
  texto,
  marcada,
  alElegir,
  children,
}: Readonly<{
  nombre: string;
  texto: string;
  marcada: boolean;
  alElegir: () => void;
  children: ReactNode;
}>) {
  return (
    <div className="flex flex-col gap-1">
      <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-text-titulo">
        <input
          type="radio"
          name={nombre}
          className="size-5 shrink-0 accent-brand-primary"
          checked={marcada}
          onChange={alElegir}
        />
        {texto}
      </label>
      {marcada && children}
    </div>
  );
}

function Quedara({ valida, texto }: Readonly<{ valida: boolean; texto: string }>) {
  return (
    <p
      className={`text-sm font-semibold ${valida ? 'text-text-titulo' : 'text-estado-vencido'}`}
      aria-live="polite"
    >
      {texto}
    </p>
  );
}

/** Congelar a un vencido o moroso: no cobrarle lo que no vino, o dejarlo congelado. */
export function CongelarConDeuda({
  socio,
  membresia,
  plan,
  pide,
  alCambiar,
  alPedir,
  alCerrar,
}: Readonly<PropsVentana>) {
  const { avisar } = useAvisos();
  const hoy = useHoy();
  const nombre = useId();
  const vencimiento = membresia.vencimiento as FechaISO;
  const ajustable = comoAjustable(membresia, plan);
  const porMeses = Boolean(plan.duracionMeses);
  const [opcion, setOpcion] = useState<Opcion>('no_cobrar');
  const [marcados, setMarcados] = useState(1);
  const [desde, setDesde] = useState<string>(vencimiento);
  const [hasta, setHasta] = useState<string>(hoy);
  const [congeladaDesde, setCongeladaDesde] = useState<string>(vencimiento);
  const [motivo, setMotivo] = useState('');
  const { errores, general, enviando, rechazar, enviar } = useEnvio(pide);
  const configuracion = useConfiguracionDeCobranza();

  const congela = opcion === 'congelar';
  const ajuste = pedidoSinCobrar(porMeses, marcados, desde, hasta);
  const prevision: PrevisionDeAjuste | null =
    congela || ajuste === null ? null : previsionDeAjuste({ hoy, ajuste, membresia: ajustable });
  const inicioCongelado = parsearFechaISO(congeladaDesde);

  function tramoDeIngresos(): Tramo | null {
    if (congela) return inicioCongelado === null ? null : { desde: inicioCongelado, hasta: hoy };
    return prevision?.ok === true ? prevision.tramo : null;
  }

  function resultado(): { ok: boolean; texto: string } | null {
    if (congela) {
      return inicioCongelado === null
        ? null
        : {
            ok: true,
            texto: `Quedará: congelada desde el ${formatearFecha(inicioCongelado)} · no debe meses atrasados`,
          };
    }
    if (prevision === null) return null;
    if (!prevision.ok) return { ok: false, texto: prevision.mensaje };
    return {
      ok: true,
      texto: textoDeQuedara({ membresia, plan, prevision, hoy, configuracion }),
    };
  }

  function congelar() {
    const validado = validar(esquemaCongelar, {
      desde: congeladaDesde,
      motivo,
      vencimientoEsperado: vencimiento,
    });
    if (!validado.ok) {
      rechazar(validado.errores);
      return;
    }
    const { datos } = validado;
    void enviar(async () => {
      if (pide) {
        await pedirAprobacion({
          tipo: 'congelar_con_deuda',
          socioId: socio.id,
          opcion: { tipo: 'congelar', desde: datos.desde },
          vencimientoEsperado: vencimiento,
          motivo: datos.motivo,
        });
        avisar(AVISO_PEDIDO);
        alPedir();
      } else {
        const { socio: alDia } = await pedir(`/v1/socios/${socio.id}/congelar`, {
          metodo: 'POST',
          cuerpo: datos,
          esquema: respuesta,
        });
        alCambiar(alDia);
        avisar('Membresía congelada.');
      }
      alCerrar();
    });
  }

  function noCobrar(sinCobrar: SinCobrar) {
    const validado = validar(esquemaAjustarVencimiento, {
      ajuste: sinCobrar,
      vencimientoEsperado: vencimiento,
      motivo,
    });
    if (!validado.ok) {
      rechazar(validado.errores);
      return;
    }
    const { datos } = validado;
    void enviar(async () => {
      if (pide) {
        await pedirAprobacion({
          tipo: 'congelar_con_deuda',
          socioId: socio.id,
          opcion: sinCobrar,
          vencimientoEsperado: vencimiento,
          motivo: datos.motivo,
        });
        avisar(AVISO_PEDIDO);
        alPedir();
      } else {
        alCambiar(await guardarAjuste(socio.id, datos));
        avisar('Vencimiento cambiado.');
      }
      alCerrar();
    });
  }

  function alEnviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (congela) congelar();
    else if (ajuste !== null) noCobrar(ajuste);
    else rechazar({ desde: 'Indica desde y hasta.' });
  }

  const quedara = resultado();
  return (
    <form onSubmit={alEnviar} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <p className="cifras text-sm text-text-strong">
        Venció el {formatearFecha(vencimiento)} · debe {textoDePeriodos(socio.mesesAdeudados, plan)}
        : {formatearPesos(socio.precioRenovacion ?? 0)}
      </p>
      <fieldset className="flex flex-col gap-1">
        <legend className="sr-only">Qué hacer con la membresía</legend>
        <OpcionRadio
          nombre={nombre}
          texto="Ya volvió, o vuelve pronto: no cobrar meses que no vino"
          marcada={!congela}
          alElegir={() => {
            setOpcion('no_cobrar');
          }}
        >
          {porMeses ? (
            <MesesSinPagar
              meses={mesesSinPagar(ajustable, hoy)}
              marcados={marcados}
              error={errores.meses}
              alMarcar={setMarcados}
            />
          ) : (
            <DiasSinCobrar
              desde={desde}
              hasta={hasta}
              minimo={vencimiento}
              hoy={hoy}
              errores={errores}
              alCambiarDesde={setDesde}
              alCambiarHasta={setHasta}
            />
          )}
        </OpcionRadio>
        <OpcionRadio
          nombre={nombre}
          texto="Todavía no vuelve: dejarla congelada desde"
          marcada={congela}
          alElegir={() => {
            setOpcion('congelar');
          }}
        >
          <div className="ml-6">
            <Entrada
              etiqueta="Congelada desde"
              type="date"
              value={congeladaDesde}
              min={membresia.inicio}
              max={hoy}
              error={errores.desde}
              onChange={(e) => {
                setCongeladaDesde(e.target.value);
              }}
            />
          </div>
        </OpcionRadio>
      </fieldset>
      <Entrada
        etiqueta="Motivo"
        maxLength={120}
        value={motivo}
        error={errores.motivo}
        onChange={(e) => {
          setMotivo(e.target.value);
        }}
      />
      {quedara !== null && <Quedara valida={quedara.ok} texto={quedara.texto} />}
      <AvisosDeAjuste socio={socio} tramo={tramoDeIngresos()} congela={congela} />
      <BotonesDeVentana
        texto="Congelar"
        pide={pide}
        enviando={enviando}
        listo={quedara?.ok !== false}
        alCerrar={alCerrar}
      />
    </form>
  );
}
