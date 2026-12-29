'use client';

import {
  esquemaConfiguracion,
  esquemaConfiguracionEntrada,
  formatearFecha,
  sumarDias,
  type Configuracion,
  type FechaISO,
} from '@corexa/shared';
import { useEffect, useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { TarjetaLogo } from '@/components/configuracion/tarjeta-logo';
import { TarjetaCobroEnLinea } from '@/components/cobro-en-linea/tarjeta-configuracion';
import { TarjetaWhatsapp } from '@/components/whatsapp/tarjeta-configuracion';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Casilla, Entrada } from '@/components/ui/campo';
import { AlertaFormulario, ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina, Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

const respuesta = z.object({ configuracion: esquemaConfiguracion });

/** Vencimientos de los ejemplos: fijos, no dependen del día en que se mira la pantalla. */
const VENCE_AVISO = '2026-03-20' as FechaISO;
const VENCE_GRACIA = '2026-03-10' as FechaISO;

function diaYMes(fecha: FechaISO): string {
  return formatearFecha(fecha).slice(0, 5);
}

/** Un campo vacío no es 0. */
function aNumero(texto: string): number {
  return texto.trim() === '' ? Number.NaN : Number(texto);
}

function ayudaAviso(texto: string): string {
  const dias = aNumero(texto);
  const base = 'Antes de vencer, el socio pasa a «Por vencer» y le corresponde el aviso (1 a 15).';
  if (!esquemaConfiguracionEntrada.shape.diasAviso.safeParse(dias).success) return base;
  const desde = diaYMes(sumarDias(VENCE_AVISO, -dias));
  return `${base} Ejemplo: con ${dias}, un plan que vence el ${diaYMes(VENCE_AVISO)} está por vencer desde el ${desde}.`;
}

function ayudaGracia(texto: string): string {
  const dias = aNumero(texto);
  const base = 'Después de vencer, el socio figura «Vencido» antes de pasar a «Moroso» (0 a 30).';
  if (!esquemaConfiguracionEntrada.shape.diasGracia.safeParse(dias).success) return base;
  const desde = diaYMes(sumarDias(VENCE_GRACIA, dias + 1));
  return `${base} Ejemplo: con ${dias}, un plan que vence el ${diaYMes(VENCE_GRACIA)} es moroso desde el ${desde}.`;
}

function Formulario({ inicial }: Readonly<{ inicial: Configuracion }>) {
  const { avisar } = useAvisos();
  const [diasAviso, setDiasAviso] = useState(String(inicial.diasAviso));
  const [diasGracia, setDiasGracia] = useState(String(inicial.diasGracia));
  const [bloquear, setBloquear] = useState(inicial.bloquearIngresoConDeuda ?? false);
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (guardando) return;
    setGeneral(null);
    const resultado = validar(esquemaConfiguracionEntrada, {
      diasAviso: aNumero(diasAviso),
      diasGracia: aNumero(diasGracia),
      bloquearIngresoConDeuda: bloquear,
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      await pedir('/v1/configuracion', {
        metodo: 'PATCH',
        cuerpo: resultado.datos,
        esquema: respuesta,
      });
      avisar('Configuración guardada.');
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
    }
    setGuardando(false);
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-5" noValidate>
      <AlertaFormulario mensaje={general} />
      <Entrada
        etiqueta="Días de aviso antes del vencimiento"
        type="number"
        inputMode="numeric"
        min={1}
        max={15}
        ayuda={ayudaAviso(diasAviso)}
        value={diasAviso}
        error={errores.diasAviso}
        onChange={(e) => {
          setDiasAviso(e.target.value);
        }}
      />
      <Entrada
        etiqueta="Días de gracia"
        type="number"
        inputMode="numeric"
        min={0}
        max={30}
        ayuda={ayudaGracia(diasGracia)}
        value={diasGracia}
        error={errores.diasGracia}
        onChange={(e) => {
          setDiasGracia(e.target.value);
        }}
      />
      <div className="flex flex-col gap-2 border-t border-borde pt-5">
        <Casilla
          etiqueta="No registrar el ingreso de quien tiene deuda o no está inscrito"
          descripcion="El cartel QR, la tablet y el registro manual no registran el ingreso de un socio vencido, moroso, sin plan o inactivo, y lo envían a recepción. El administrador y el staff pueden autorizar un ingreso desde la ficha del socio."
          checked={bloquear}
          onChange={(e) => {
            setBloquear(e.target.checked);
          }}
        />
        {bloquear && (
          <p className="rounded-control bg-estado-moroso-fondo px-3 py-2 text-sm text-estado-moroso">
            Antes de guardar, revisa la lista de Morosos: quien figure con deuda no podrá marcar su
            ingreso hasta que regularice.
          </p>
        )}
      </div>
      <Boton type="submit" cargando={guardando} className="sm:self-start">
        Guardar cambios
      </Boton>
    </form>
  );
}

export default function PaginaConfiguracion() {
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/configuracion', { esquema: respuesta }),
    'configuracion',
  );

  useEffect(() => {
    document.title = 'Configuración · Corexa Gym';
  }, []);

  return (
    <>
      <EncabezadoPagina
        titulo="Configuración"
        descripcion="Cuándo se avisa a los socios, cuándo pasan a morosos y si se les permite ingresar con deuda."
      />
      {cargando && <Esqueleto filas={3} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && (
        <Tarjeta className="max-w-xl">
          <Formulario inicial={datos.configuracion} />
        </Tarjeta>
      )}
      <TarjetaLogo />
      <TarjetaCobroEnLinea />
      <TarjetaWhatsapp />
    </>
  );
}
