import { VERSION_TERMINOS } from '@corexa/shared';
import type { DocumentoLegal } from './tipos';

/**
 * Términos de uso y acuerdo de tratamiento de datos entre COREXA y cada gimnasio. El gimnasio es
 * el responsable de los datos de sus socios (Ley 21.719) y COREXA los trata por su encargo.
 * Cambiar el texto exige cambiar `VERSION_TERMINOS`: así el administrador vuelve a aceptarlos.
 */
export function terminosDeUso(proveedor: string): DocumentoLegal {
  return {
    titulo: 'Términos de uso y acuerdo de tratamiento de datos',
    version: VERSION_TERMINOS,
    secciones: [
      {
        titulo: '1. Quién presta el servicio',
        parrafos: [
          'COREXA Gym es un software para administrar un gimnasio: socios, planes, pagos, morosos, ingreso con QR y avisos por correo y WhatsApp. Lo presta:',
          proveedor,
          'En este texto, «COREXA» es quien presta el servicio y «el gimnasio» es el establecimiento que lo contrata, representado por su administrador, que acepta estos términos.',
        ],
      },
      {
        titulo: '2. El servicio',
        parrafos: [
          'COREXA entrega el servicio tal como está y lo mejora de forma continua. Puede haber interrupciones por mantención o por fallas de los proveedores de los que depende, y no se garantiza una disponibilidad ininterrumpida.',
          'Los datos y las cuentas del gimnasio están separados de los de cualquier otro gimnasio.',
        ],
      },
      {
        titulo: '3. Cuentas y uso',
        parrafos: [
          'El administrador responde por las cuentas de su personal, por mantener en reserva las contraseñas y por quitar el acceso a quien deje de trabajar en el gimnasio.',
          'El gimnasio usa COREXA solo para administrar su propio negocio y de forma lícita. Los avisos por correo y WhatsApp solo se envían a socios que dieron su consentimiento; el gimnasio responde de que ese consentimiento sea real.',
          'El gimnasio es quien cobra a sus socios y responde de cumplir las reglas de cobranza. COREXA limita la frecuencia de los avisos automáticos, pero no controla los mensajes que envía el personal del gimnasio. El gimnasio debe registrar solo el contacto del socio o de su representante.',
        ],
      },
      {
        titulo: '4. Precio y pago',
        parrafos: [
          'El servicio se paga con una suscripción mensual según el plan acordado con el gimnasio, por transferencia bancaria o, si está disponible en el panel, en línea con Mercado Pago. Si paga por transferencia, el gimnasio avisa su pago desde el panel y COREXA lo registra al verlo en su cuenta. Si paga en línea, el pago se registra cuando Mercado Pago lo confirma. Los datos de la tarjeta o cuenta se entregan directamente a Mercado Pago; COREXA no los ve.',
          'Si el pago se atrasa más de 7 días, COREXA puede suspender el acceso. La suspensión no borra datos: el acceso se reactiva al regularizar el pago.',
          'Los meses ya pagados no se devuelven si el gimnasio deja de usar COREXA antes de que terminen. Los pagos duplicados o hechos por error sí se devuelven.',
        ],
      },
      {
        titulo: '5. Cobro en línea a los socios',
        parrafos: [
          'Si su plan lo incluye, el gimnasio puede cobrar a sus socios en línea con Mercado Pago, que actúa como el procesador de pagos del gimnasio. El gimnasio conecta su propia cuenta y autoriza a COREXA a crear los cobros y consultar su estado. El dinero llega directo a la cuenta del gimnasio: COREXA no lo recibe, no lo retiene y no cobra comisión por él. Las comisiones, plazos de abono, devoluciones y contracargos se rigen por las condiciones que el gimnasio tenga con Mercado Pago, y las devoluciones se hacen desde esa cuenta. COREXA guarda cifradas las credenciales de la conexión, y el gimnasio puede apagar el cobro cuando quiera, y desconectar su cuenta cuando no haya pagos en curso.',
          'COREXA registra el pago cuando Mercado Pago lo confirma. Lo que no pueda registrar solo queda señalado para que el gimnasio lo revise, y es el gimnasio quien decide si devuelve el dinero o lo registra.',
        ],
      },
      {
        titulo: '6. Cobro automático a los socios',
        parrafos: [
          'Si su plan lo incluye, el gimnasio puede ofrecer a sus socios pagar su plan de forma automática: el socio inscribe su tarjeta una vez y Mercado Pago le cobra el monto de su plan en cada vencimiento, hasta que el socio lo cancele. El gimnasio decide si lo ofrece y puede apagarlo cuando quiera; al hacerlo, los cobros automáticos de todos sus socios se cancelan.',
          'Cada cargo paga un periodo del plan del socio y, cuando Mercado Pago lo confirma, COREXA mueve su vencimiento. Si el socio paga además en recepción o por el enlace, el cargo igual se hará: lo que COREXA no pueda registrar solo queda señalado para que el gimnasio lo revise, y es el gimnasio quien decide si devuelve el dinero. Si el monto sube, el gimnasio informa al socio con al menos 7 días de anticipación al cargo; una baja rige de inmediato.',
          'El socio puede cancelar cuando quiera desde el enlace de su página de pago, sin pedir permiso a nadie, y también desde Mercado Pago si tiene una cuenta allí. El gimnasio también puede cancelarlo desde la ficha del socio. Los cobros automáticos se cancelan solos si el socio se congela, cambia de plan o de vencimiento, o si el gimnasio deja de ofrecerlos. COREXA no recibe el dinero ni lo retiene, no cobra comisión por él, y no ve ni guarda los datos de la tarjeta, que el socio entrega directamente a Mercado Pago.',
        ],
      },
      {
        titulo: '7. Avisos automáticos por WhatsApp',
        parrafos: [
          'Si su plan lo incluye, el gimnasio puede conectar su propia cuenta de WhatsApp Business y autorizar a COREXA a enviar desde ella los avisos a sus socios. La cuenta y el número son del gimnasio, que acepta las condiciones de Meta y le paga directamente los mensajes. COREXA no recibe ese dinero ni ve los datos de la tarjeta, y no responde por los cambios de precio, suspensiones o rechazos que decida Meta.',
          'El gimnasio solo puede activar estos avisos para socios que los aceptaron, y responde de que ese permiso sea real, también cuando lo carga desde un archivo. Si un socio responde BAJA, COREXA retira su permiso, y el gimnasio solo puede volver a activarlo si el socio lo pide.',
          'COREXA guarda cifrada la clave de la conexión y la usa solo para enviar los avisos, crear los mensajes en la cuenta del gimnasio y saber si llegaron. No lee ni guarda las conversaciones: revisa las respuestas solo para reconocer una baja. No garantiza que cada aviso llegue; cuando no puede enviarlo por WhatsApp, usa el correo si el socio lo aceptó. El gimnasio puede desconectar su cuenta cuando quiera, y COREXA borra la clave.',
        ],
      },
      {
        titulo: '8. Datos de los socios: quién es quién',
        parrafos: [
          'El gimnasio es el responsable de los datos personales de sus socios: decide para qué y cómo se usan. COREXA es su encargado: los trata solo por cuenta del gimnasio, para prestarle el servicio, y no los usa para ningún otro fin, no los vende ni los cede.',
          'Las personas que acceden a los datos en COREXA están obligadas a mantener reserva. COREXA aplica medidas de seguridad: cada gimnasio solo accede a sus propios datos, las contraseñas se guardan cifradas, la conexión es cifrada y los cambios importantes quedan registrados en una bitácora de auditoría.',
          'El encargo dura mientras el gimnasio use COREXA y termina cuando los datos se devuelven o se eliminan. Si COREXA detecta una vulneración de seguridad que afecte esos datos, la informa al gimnasio según la sección 12.',
        ],
      },
      {
        titulo: '9. Datos que se tratan',
        parrafos: [
          'De los socios: RUT, nombre, teléfono y, si el gimnasio los registra, correo, fecha de nacimiento y sexo; plan y membresía, pagos, fechas y horas de ingreso, y los consentimientos de contacto con su fecha.',
          'Del personal del gimnasio: nombre, correo, rol y registro de sus sesiones y acciones.',
          'El gimnasio debe registrar solo los datos que necesita y mantenerlos al día.',
        ],
      },
      {
        titulo: '10. Proveedores y datos fuera de Chile',
        parrafos: [
          'Para prestar el servicio, COREXA usa proveedores de infraestructura: alojamiento y base de datos (Render, en Estados Unidos), envío de correo (Resend), dominio y red (Cloudflare); si el gimnasio activa el envío por WhatsApp, Meta; y, si activa el cobro en línea, Mercado Pago, que procesa los pagos de los socios. Por eso los datos pueden almacenarse o procesarse fuera de Chile.',
          'COREXA elige proveedores con medidas de seguridad adecuadas.',
          'Al aceptar estos términos, el gimnasio autoriza a COREXA a encargar parte del tratamiento a los proveedores de esta lista, solo para prestar el servicio. Si COREXA quiere agregar o reemplazar uno, lo avisa al menos 15 días antes, y el gimnasio puede terminar el servicio si no está de acuerdo. COREXA sigue respondiendo por lo que hagan esos proveedores con los datos.',
        ],
      },
      {
        titulo: '11. Acceso de soporte',
        parrafos: [
          'Para ayudar al gimnasio, quien presta el servicio puede entrar a su cuenta con un usuario llamado «Soporte COREXA». Ese acceso queda registrado, dura como máximo 8 horas y el administrador lo ve en su lista de usuarios.',
        ],
      },
      {
        titulo: '12. Incidentes de seguridad',
        parrafos: [
          'Si COREXA detecta un incidente que afecte datos de los socios del gimnasio, se lo informará sin demora injustificada y, cuando sea posible, dentro de 72 horas, con lo que se sepa y las medidas tomadas, para que el gimnasio cumpla con sus propias obligaciones.',
        ],
      },
      {
        titulo: '13. Derechos de los socios',
        parrafos: [
          'Los socios pueden pedir al gimnasio acceso, rectificación, supresión, oposición, portabilidad y bloqueo de sus datos. El gimnasio los atiende, y COREXA lo ayuda con las herramientas del panel, como corregir o exportar los datos de un socio. Si un socio se dirige directamente a COREXA, se le derivará al gimnasio.',
        ],
      },
      {
        titulo: '14. Término del servicio y devolución de datos',
        parrafos: [
          'El gimnasio puede dejar de usar COREXA cuando quiera. Mientras tenga acceso, puede exportar sus datos desde el panel. Al terminar el servicio, el gimnasio tiene 30 días para exportar sus datos. Después, COREXA elimina los de sus socios dentro de los 30 días siguientes, o antes si el gimnasio lo pide por escrito, salvo lo que la ley obligue a conservar. Las copias de respaldo del proveedor de alojamiento se eliminan según el ciclo de ese proveedor.',
        ],
      },
      {
        titulo: '15. Responsabilidad',
        parrafos: [
          'La responsabilidad total de COREXA frente al gimnasio por cualquier causa se limita a lo que el gimnasio pagó por el servicio en los 12 meses anteriores al hecho, salvo dolo o culpa grave, o lo que la ley no permita limitar. COREXA no responde por lucro cesante ni por decisiones que el gimnasio tome con la información del sistema.',
        ],
      },
      {
        titulo: '16. Cambios y ley aplicable',
        parrafos: [
          'Si estos términos cambian, el administrador deberá aceptar la nueva versión para seguir usando el panel. Se rigen por las leyes de Chile y cualquier conflicto se somete a sus tribunales ordinarios de justicia.',
        ],
      },
    ],
  };
}
