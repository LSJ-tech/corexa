'use client';

import { CODIGOS_ERROR, esquemaEnlacePago, type EnlacePago } from '@corexa/shared';
import { useState } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta } from '@/components/ui/tarjeta';
import { ErrorApi, pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

/**
 * El enlace de pago del socio. La ficha lo pide una sola vez y lo usan la tarjeta y el botón de
 * WhatsApp. `activo` es falso para quien no registra pagos: no se pide nada.
 */
export function useEnlaceDePago(socioId: string, activo: boolean) {
  const [nuevo, setNuevo] = useState<{ de: string; enlace: EnlacePago } | null>(null);
  const consulta = useConsulta(
    () =>
      activo
        ? pedir(`/v1/socios/${socioId}/enlace-pago`, { esquema: esquemaEnlacePago })
        : Promise.resolve(null),
    `enlace-pago-${socioId}-${String(activo)}`,
  );
  const enlace = nuevo?.de === socioId ? nuevo.enlace : consulta.datos;
  return {
    consulta,
    enlace,
    /** La dirección que se puede mandar ahora: solo con el cobro encendido. */
    urlPago: enlace?.encendido === true ? enlace.url : undefined,
    reemplazar: (otro: EnlacePago) => {
      setNuevo({ de: socioId, enlace: otro });
    },
  };
}

/**
 * El enlace de pago del socio, para copiarlo y mandarlo por WhatsApp o correo. Solo aparece si el
 * plan del gimnasio incluye el cobro en línea y el cobro está encendido: sin la función del plan
 * la API responde 403 y la tarjeta no se muestra ni avisa nada.
 */
export function EnlaceDePago({
  socioId,
  estado,
}: Readonly<{ socioId: string; estado: ReturnType<typeof useEnlaceDePago> }>) {
  const { avisar } = useAvisos();
  const [cambiando, setCambiando] = useState(false);
  const [regenerando, setRegenerando] = useState(false);
  const { consulta, enlace, reemplazar } = estado;

  const sinFuncion =
    consulta.error instanceof ErrorApi &&
    consulta.error.codigo === CODIGOS_ERROR.FUNCION_NO_INCLUIDA;
  if (sinFuncion || (enlace !== null && !enlace.encendido)) return null;

  async function copiar(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      avisar('Enlace copiado.');
    } catch {
      avisar('No pudimos copiar el enlace. Selecciónalo y cópialo a mano.', 'error');
    }
  }

  async function regenerar() {
    setRegenerando(true);
    try {
      const respuesta = await pedir(`/v1/socios/${socioId}/enlace-pago/regenerar`, {
        metodo: 'POST',
        esquema: esquemaEnlacePago,
      });
      reemplazar(respuesta);
      avisar('Enlace nuevo listo. El anterior ya no funciona.');
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo generar el enlace nuevo.', 'error');
    } finally {
      setRegenerando(false);
      setCambiando(false);
    }
  }

  return (
    <Tarjeta>
      <h2 className="mb-1 text-base font-bold">Pago en línea</h2>
      <p className="mb-3 text-sm text-text-muted">
        Manda este enlace al socio para que pague su mensualidad con Mercado Pago.
      </p>
      {consulta.cargando && <Esqueleto filas={2} />}
      {consulta.error !== null && (
        <ErrorCarga mensaje={consulta.error.message} reintentar={consulta.recargar} />
      )}
      {enlace !== null && (
        <div className="flex flex-col items-start gap-3">
          <p className="cifras w-full text-sm break-all text-text-strong select-all">
            {enlace.url}
          </p>
          <div className="flex flex-wrap gap-2">
            <Boton
              variante="secundario"
              onClick={() => {
                void copiar(enlace.url);
              }}
            >
              Copiar enlace de pago
            </Boton>
            <Boton
              variante="fantasma"
              onClick={() => {
                setCambiando(true);
              }}
            >
              Generar enlace nuevo
            </Boton>
          </div>
        </div>
      )}
      <Dialogo
        abierto={cambiando}
        titulo="¿Generar un enlace nuevo?"
        alCerrar={() => {
          setCambiando(false);
        }}
      >
        <p className="mb-6 text-text-strong">
          El enlace anterior dejará de funcionar. Hazlo si el socio lo compartió o lo mandaste a la
          persona equivocada.
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton
            variante="secundario"
            onClick={() => {
              setCambiando(false);
            }}
          >
            Cancelar
          </Boton>
          <Boton cargando={regenerando} onClick={() => void regenerar()}>
            Sí, generar enlace nuevo
          </Boton>
        </div>
      </Dialogo>
    </Tarjeta>
  );
}
