'use client';

import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

/**
 * Un QR (el de un socio, el cartel o el de activación), dibujado en el navegador: el código no
 * viaja a ningún otro servicio.
 */
export function ImagenQr({
  contenido,
  alt = 'Código QR de acceso',
  className = '',
}: Readonly<{ contenido: string; alt?: string; className?: string }>) {
  const [imagen, setImagen] = useState<{ de: string; url: string } | null>(null);

  useEffect(() => {
    let vigente = true;
    void QRCode.toDataURL(contenido, { width: 400, margin: 2, errorCorrectionLevel: 'M' }).then(
      (url) => {
        if (vigente) setImagen({ de: contenido, url });
      },
    );
    return () => {
      vigente = false;
    };
  }, [contenido]);

  if (imagen?.de !== contenido) return <div className={`aspect-square bg-surface ${className}`} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- imagen generada aquí mismo
    <img src={imagen.url} alt={alt} className={`aspect-square ${className}`} />
  );
}
