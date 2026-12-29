'use client';

import type { AlcanceCambioCodigo } from '@corexa/shared';
import { useEffect, useId, useRef } from 'react';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';

interface PropsDialogoCambiarCodigo {
  abierto: boolean;
  /** Con Mi carnet encendido se elige entre cambiar solo el QR o también el enlace. */
  conCarnet: boolean;
  /** La opción que se está guardando. */
  guardando: AlcanceCambioCodigo | null;
  alCerrar: () => void;
  alCambiar: (alcance?: AlcanceCambioCodigo) => void;
}

const OPCIONES = [
  {
    alcance: 'qr',
    variante: 'primario',
    boton: 'Cambiar solo el QR',
    cuando:
      'Si perdió la tarjeta o anda circulando una foto de su QR. Su enlace y su ícono siguen sirviendo: mostrarán el QR nuevo la próxima vez que los abra.',
  },
  {
    alcance: 'qr_y_enlace',
    variante: 'secundario',
    boton: 'Cambiar QR y enlace',
    cuando:
      'Si el enlace le llegó a otra persona o perdió el celular. Necesitará el enlace nuevo y agregar el ícono otra vez.',
  },
] as const;

/** Las dos acciones con Mi carnet encendido (diseño 2026-12-25, §14). Ninguna viene elegida. */
function OpcionesDeCarnet({
  guardando,
  alCerrar,
  alCambiar,
}: Readonly<Pick<PropsDialogoCambiarCodigo, 'guardando' | 'alCerrar' | 'alCambiar'>>) {
  const id = useId();
  const zonaCancelar = useRef<HTMLDivElement>(null);
  // El diálogo enfoca su primer botón: se pasa a Cancelar para que un Enter no cambie nada.
  useEffect(() => {
    zonaCancelar.current?.querySelector('button')?.focus();
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-text-strong">
        El QR de ahora, la tarjeta impresa y las fotos dejarán de servir de inmediato.
      </p>
      {OPCIONES.map(({ alcance, variante, boton, cuando }) => (
        <div
          key={alcance}
          className="flex flex-col gap-3 rounded-tarjeta border border-borde p-4 sm:items-start"
        >
          <p id={`${id}-${alcance}`} className="text-sm text-text-strong">
            {cuando}
          </p>
          <Boton
            variante={variante}
            aria-describedby={`${id}-${alcance}`}
            cargando={guardando === alcance}
            disabled={guardando !== null}
            onClick={() => {
              alCambiar(alcance);
            }}
          >
            {boton}
          </Boton>
        </div>
      ))}
      <div ref={zonaCancelar} className="flex flex-col sm:flex-row sm:justify-end">
        <Boton variante="fantasma" disabled={guardando !== null} onClick={alCerrar}>
          Cancelar
        </Boton>
      </div>
    </div>
  );
}

/** Confirma el cambio del código de un socio. */
export function DialogoCambiarCodigo({
  abierto,
  conCarnet,
  guardando,
  alCerrar,
  alCambiar,
}: Readonly<PropsDialogoCambiarCodigo>) {
  return (
    <Dialogo
      abierto={abierto}
      titulo="¿Cambiar el código?"
      alCerrar={alCerrar}
      bloqueado={guardando !== null}
    >
      {conCarnet ? (
        <OpcionesDeCarnet guardando={guardando} alCerrar={alCerrar} alCambiar={alCambiar} />
      ) : (
        <>
          <p className="mb-6 text-text-strong">
            El código y la tarjeta anteriores dejarán de servir de inmediato. Hazlo si el socio los
            perdió o los prestó.
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Boton variante="secundario" onClick={alCerrar}>
              Cancelar
            </Boton>
            <Boton
              onClick={() => {
                alCambiar();
              }}
            >
              Sí, cambiar el código
            </Boton>
          </div>
        </>
      )}
    </Dialogo>
  );
}
