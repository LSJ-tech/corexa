import { Casilla } from '@/components/ui/campo';

/** Los permisos sobre los datos del menor, que marca su mamá, papá o tutor. */
export function PermisosDelAdulto({
  gimnasio,
  aceptaCorreo,
  aceptaWhatsapp,
  errorCorreo,
  alCorreo,
  alWhatsapp,
}: Readonly<{
  gimnasio: string;
  aceptaCorreo: boolean;
  aceptaWhatsapp: boolean;
  errorCorreo?: string;
  alCorreo: (acepta: boolean) => void;
  alWhatsapp: (acepta: boolean) => void;
}>) {
  return (
    <>
      <Casilla
        etiqueta="Acepto recibir por correo los avisos de su plan y sus pagos"
        checked={aceptaCorreo}
        error={errorCorreo}
        onChange={(e) => {
          alCorreo(e.target.checked);
        }}
      />
      <Casilla
        etiqueta={`Acepto que ${gimnasio} escriba por WhatsApp a su celular sobre su plan y sus pagos, y si deja de venir (opcional)`}
        checked={aceptaWhatsapp}
        onChange={(e) => {
          alWhatsapp(e.target.checked);
        }}
      />
    </>
  );
}
