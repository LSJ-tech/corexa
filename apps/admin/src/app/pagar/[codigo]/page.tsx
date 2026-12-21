'use client';

import { formatearFecha, type EstadoPagina } from '@corexa/shared';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { PaginaPublica } from '@/components/pagina-publica';
import { CobroAutomaticoSocio } from '@/components/cobro-en-linea/cobro-automatico-socio';
import { leerEstadoPagina, TEXTO_SIN_CONEXION } from '@/components/cobro-en-linea/pagar-api';
import { ResumenDeuda } from '@/components/cobro-en-linea/resumen-deuda';
import { Boton } from '@/components/ui/boton';

type Estado = { tipo: 'cargando' } | { tipo: 'error' } | { tipo: 'listo'; pagina: EstadoPagina };

const TEXTO_NO_DISPONIBLE = 'El pago en línea no está disponible.';
const TEXTO_YA_TIENE_AUTOMATICO = 'Tienes cobro automático: no necesitas pagar aquí.';

function Mensaje({ children }: Readonly<{ children: string }>) {
  return <p className="text-lg font-semibold text-text-titulo">{children}</p>;
}

interface PropsContenido {
  pagina: EstadoPagina;
  codigo: string;
  alCambiar: () => void;
  alCancelar: (llegaAMercadoPago: boolean) => void;
}

function Contenido({ pagina, codigo, alCambiar, alCancelar }: Readonly<PropsContenido>) {
  switch (pagina.tipo) {
    case 'puede_pagar':
      return (
        <>
          <p>Hola, {pagina.nombre}.</p>
          {pagina.automatico?.tipo === 'activo' && (
            // Con el cobro automático en curso, pagar aquí a mano duplicaría el cargo que viene.
            <p className="rounded-control bg-surface px-3 py-2 font-medium">
              {TEXTO_YA_TIENE_AUTOMATICO}
            </p>
          )}
          <ResumenDeuda
            codigo={codigo}
            periodosMaximo={pagina.periodosMaximo}
            precioPorPeriodo={pagina.precioPorPeriodo}
            etiqueta={pagina.etiqueta}
          />
          <CobroAutomaticoSocio
            codigo={codigo}
            automatico={pagina.automatico}
            alCambiar={alCambiar}
            alCancelar={alCancelar}
          />
        </>
      );
    case 'al_dia':
      return (
        <>
          <p>Hola, {pagina.nombre}.</p>
          <Mensaje>{`Estás al día hasta el ${formatearFecha(pagina.vencimiento)}.`}</Mensaje>
          <CobroAutomaticoSocio
            codigo={codigo}
            automatico={pagina.automatico}
            alCambiar={alCambiar}
            alCancelar={alCancelar}
          />
        </>
      );
    case 'solo_cancelar':
      // No se ofrece pagar ni inscribirse: solo cancelar el cobro automático que ya tiene.
      return (
        <>
          <p>Hola, {pagina.nombre}.</p>
          <Mensaje>Por ahora no puedes pagar desde este enlace. Acércate a recepción.</Mensaje>
          <CobroAutomaticoSocio
            codigo={codigo}
            automatico={pagina.automatico}
            alCambiar={alCambiar}
            alCancelar={alCancelar}
          />
        </>
      );
    case 'recepcion':
      return <Mensaje>Acércate a recepción.</Mensaje>;
    case 'no_disponible':
      return <Mensaje>{TEXTO_NO_DISPONIBLE}</Mensaje>;
  }
}

/** Lo que abre el socio desde el enlace que le mandó su gimnasio. Sin clave ni RUT. */
export default function PaginaPagar() {
  const { codigo } = useParams<{ codigo: string }>();
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' });
  const [intento, setIntento] = useState(0);
  // Lo que el socio acaba de hacer y la página ya no muestra por sí sola.
  const [aviso, setAviso] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Pagar mi mensualidad · Corexa Gym';
    let vigente = true;
    leerEstadoPagina(codigo)
      .then((pagina) => {
        if (vigente) setEstado({ tipo: 'listo', pagina });
      })
      .catch(() => {
        if (vigente) setEstado({ tipo: 'error' });
      });
    return () => {
      vigente = false;
    };
  }, [codigo, intento]);

  const gimnasio =
    estado.tipo === 'listo' && 'gimnasio' in estado.pagina ? estado.pagina.gimnasio : null;

  return (
    <PaginaPublica titulo={gimnasio ?? 'Pagar mi mensualidad'}>
      {estado.tipo === 'cargando' && <p aria-busy="true">Cargando…</p>}
      {aviso !== null && (
        <p role="status" className="rounded-control bg-surface px-3 py-2 font-medium">
          {aviso}
        </p>
      )}
      {estado.tipo === 'listo' && (
        <Contenido
          pagina={estado.pagina}
          codigo={codigo}
          alCambiar={() => {
            setIntento((n) => n + 1);
          }}
          alCancelar={(llegaAMercadoPago) => {
            setAviso(
              llegaAMercadoPago
                ? 'Cancelamos tu cobro automático. Ya no se te cobrará solo.'
                : 'Guardamos la cancelación de tu cobro automático, pero Mercado Pago todavía no la recibe y puede seguir cobrándote. Para detenerlo ya, cancélalo también dentro de tu cuenta de Mercado Pago.',
            );
            setIntento((n) => n + 1);
          }}
        />
      )}
      {estado.tipo === 'error' && (
        <>
          <Mensaje>{TEXTO_SIN_CONEXION}</Mensaje>
          <Boton
            variante="secundario"
            onClick={() => {
              setEstado({ tipo: 'cargando' });
              setIntento((n) => n + 1);
            }}
          >
            Reintentar
          </Boton>
        </>
      )}
    </PaginaPublica>
  );
}
