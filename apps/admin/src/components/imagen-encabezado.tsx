'use client';

import { useState } from 'react';

function Imagen({ src }: Readonly<{ src: string }>) {
  const [fallo, setFallo] = useState(false);
  // Sin hueco ni ícono roto.
  if (fallo) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- viene de la API: no hay nada que optimizar
    <img
      src={src}
      // Decorativa: el nombre va al lado.
      alt=""
      width={72}
      height={72}
      // El borde distingue un fondo blanco sobre la tarjeta blanca.
      className="size-18 shrink-0 self-center rounded-[22%] ring-1 ring-borde"
      onError={() => {
        setFallo(true);
      }}
    />
  );
}

/** La imagen sobre el título de una página. Con otra dirección se vuelve a intentar. */
export function ImagenEncabezado({ src }: Readonly<{ src: string }>) {
  return <Imagen key={src} src={src} />;
}
