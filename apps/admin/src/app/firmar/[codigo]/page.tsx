'use client';

import { useParams } from 'next/navigation';
import { useEffect } from 'react';
import { Firma } from '@/components/firmar/firma';

/** Donde la mamá, el papá o el tutor autoriza los datos de una persona menor de edad. */
export default function PaginaFirmar() {
  const { codigo } = useParams<{ codigo: string }>();

  useEffect(() => {
    document.title = 'Autorización · Corexa Gym';
  }, []);

  return <Firma key={codigo} codigo={codigo} />;
}
