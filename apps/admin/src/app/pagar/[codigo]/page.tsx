'use client';

import { formatearFecha, type EstadoPagina } from '@corexa/shared';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { PaginaPublica } from '@/components/pagina-publica';
import { leerEstadoPagina, TEXTO_SIN_CONEXION } from '@/components/cobro-en-linea/pagar-api';
import { ResumenDeuda } from '@/components/cobro-en-linea/resumen-deuda';
import { Boton } from '@/components/ui/boton';

type Estado = { tipo: 'cargando' } | { tipo: 'error' } | { tipo: 'listo'; pagina: EstadoPagina };

const TEXTO_NO_DISPONIBLE = 'El pago en línea no está disponible.';

function Mensaje({ children }: Readonly<{ children: string }>) {
  return <p className="text-lg font-semibold text-text-titulo">{children}</p>;
}

function Contenido({ pagina, codigo }: Readonly<{ pagina: EstadoPagina; codigo: string }>) {
  switch (pagina.tipo) {
    case 'puede_pagar':
      return (
        <>
          <p>Hola, {pagina.nombre}.</p>
          <ResumenDeuda
            codigo={codigo}
            periodosMaximo={pagina.periodosMaximo}
            precioPorPeriodo={pagina.precioPorPeriodo}
            etiqueta={pagina.etiqueta}
          />
        </>
      );
    case 'al_dia':
      return (
        <>
          <p>Hola, {pagina.nombre}.</p>
          <Mensaje>{`Estás al día hasta el ${formatearFecha(pagina.vencimiento)}.`}</Mensaje>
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
      {estado.tipo === 'listo' && <Contenido pagina={estado.pagina} codigo={codigo} />}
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
