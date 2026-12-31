/** Lo que el gimnasio tiene que saber antes de conectar (diseño 2026-12-25, §8). */

/** La página oficial de precios: la tarifa la pone Meta y cambia, así que no se muestran montos. */
export function EnlacePrecios() {
  return (
    <a
      href="https://business.whatsapp.com/products/platform-pricing"
      target="_blank"
      rel="noreferrer"
      className="font-semibold text-brand-primary underline"
    >
      Ver los precios de Meta
    </a>
  );
}

export function ExplicacionWhatsapp() {
  return (
    <ul className="flex list-disc flex-col gap-2 pl-5 text-sm text-text-strong">
      <li>
        Tus avisos siguen saliendo por correo. WhatsApp los refuerza con dos recordatorios: el día
        en que vence el plan y unos días después, si sigue sin renovar.
      </li>
      <li>
        Necesitas un número que sea <strong>solo para los avisos</strong>: no el que usas en
        WhatsApp en tu celular. Nadie leerá lo que respondan ahí.
      </li>
      <li>
        Meta cobra cada mensaje a la tarjeta que registres en Meta. <EnlacePrecios />
      </li>
      <li>Tienes que ser administrador de la cuenta de Facebook de tu negocio.</li>
    </ul>
  );
}
