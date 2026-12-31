import { VERSION_AVISO_PRIVACIDAD } from '@corexa/shared';
import type { DocumentoLegal } from './tipos';

/**
 * Aviso de privacidad para los socios de un gimnasio. El responsable es el gimnasio; COREXA es su
 * encargado (ver `terminosDeUso`). Se muestra desde el cartel QR de ingreso.
 */
export function avisoDePrivacidad(gimnasio: string): DocumentoLegal {
  return {
    titulo: `Aviso de privacidad de ${gimnasio}`,
    version: VERSION_AVISO_PRIVACIDAD,
    secciones: [
      {
        titulo: 'Quién usa tus datos',
        parrafos: [
          `${gimnasio} es el responsable de tus datos personales. Para administrar el gimnasio usa COREXA Gym, un software que guarda y procesa tus datos por encargo del gimnasio, solo para ese fin.`,
        ],
      },
      {
        titulo: 'Qué datos guarda',
        parrafos: [
          'Tu RUT, nombre y teléfono; si los entregaste, tu correo, fecha de nacimiento y sexo; tu plan y membresía; tus pagos; la fecha y hora de cada ingreso al gimnasio; si aceptaste recibir avisos por WhatsApp o correo, y cuándo lo aceptaste; si pediste dejar de recibirlos, y cuándo; los avisos que se te enviaron, con su fecha y si llegaron; y si el gimnasio te contactó porque dejaste de venir, y cuándo.',
        ],
      },
      {
        titulo: 'Para qué los usa',
        parrafos: [
          [
            'Administrar tu membresía, tus pagos y tu ingreso al gimnasio.',
            'Avisarte cuando tu plan está por vencer o venció, solo si aceptaste recibir esos avisos.',
            'Avisarte por correo sobre tu cobro automático: cambios de monto y la invitación a inscribirte (esta última solo si lo pediste o aceptaste correos).',
            'Escribirte si dejas de venir, solo si aceptaste recibir avisos por WhatsApp o correo.',
            'Cumplir obligaciones legales y atender tus solicitudes.',
          ],
        ],
      },
      {
        titulo: 'Con quién se comparten',
        parrafos: [
          'Con COREXA y con los proveedores que permiten que el sistema funcione (alojamiento, envío de correo y, si el gimnasio lo activa, WhatsApp). No se venden ni se ceden a terceros con fines comerciales. Solo se entregan a una autoridad si la ley lo exige.',
          'Si tu gimnasio cobra en línea y decides pagar así, el pago lo procesa Mercado Pago, el medio de pago de tu gimnasio. COREXA le envía el monto, el nombre del gimnasio, un código del cobro y la dirección de tu página de pago, no tu nombre, RUT, teléfono ni correo. Tus datos de tarjeta o cuenta los entregas directamente a Mercado Pago, que los trata según sus propias condiciones (mercadopago.cl/privacidad); COREXA no los ve.',
          'Si tu gimnasio ofrece el cobro automático y decides inscribirte, escribes tu correo en la página de pago y COREXA se lo entrega a Mercado Pago, que lo necesita para crear tu suscripción y te lo pedirá de nuevo como comprobante. COREXA lo guarda solo para avisarte si cambia el monto que se te cobra o, si se te cancela el cobro automático, para invitarte a inscribirte de nuevo (esto último solo si aceptaste recibir correos). Puedes cancelar el cobro automático cuando quieras desde tu enlace de pago. Ese correo se borra 90 días después de que se cancele, o antes si pides eliminar tus datos.',
          'Si tu gimnasio envía avisos automáticos por WhatsApp y los aceptaste, Meta, la empresa de WhatsApp, recibe tu número y el texto del aviso: tu nombre, el nombre del gimnasio y que tu plan vence o está pendiente de renovar. Si el aviso trae un botón para pagar, incluye también el código de tu enlace de pago. La política de privacidad de WhatsApp está en whatsapp.com/legal/privacy-policy.',
          'Esos proveedores pueden estar fuera de Chile; por ejemplo, el alojamiento está en Estados Unidos.',
        ],
      },
      {
        titulo: 'Cuánto tiempo',
        parrafos: [
          'Mientras seas socio y por el tiempo que la ley exija después. Cuando ya no sean necesarios, el gimnasio los elimina o los anonimiza.',
          'Si pides que se eliminen tus datos, el gimnasio borra tu RUT, nombre, teléfono, correo y consentimientos. Durante 7 días quedan guardados, apartados y sin uso, solo para poder deshacer un error; después se borran definitivamente. Las copias de seguridad del sistema pueden conservarlos hasta 3 días más, hasta que se renuevan. Los registros de pagos e ingresos se conservan sin tu identidad, porque el gimnasio debe mantenerlos por obligación contable y tributaria.',
          'Si actualizas tus datos con el QR o el enlace del gimnasio, lo que envías queda guardado hasta que el gimnasio lo revise, y a lo más 30 días desde tu último envío.',
        ],
      },
      {
        titulo: 'Tus derechos',
        parrafos: [
          'Puedes pedir acceso a tus datos, que se corrijan, que se eliminen, oponerte a algún uso, pedir una copia o que se bloqueen, según las leyes chilenas de protección de datos personales. Pídelo en la recepción del gimnasio, que es quien responde.',
          'Si crees que tus derechos no se respetaron, puedes reclamar ante los tribunales de justicia y, desde que entre en funciones, ante la Agencia de Protección de Datos Personales.',
        ],
      },
      {
        titulo: 'Avisos por WhatsApp y correo',
        parrafos: [
          'Solo los recibes si diste tu permiso. Por correo te llegan los avisos de tu plan y el comprobante de tus pagos; por WhatsApp, a lo más dos recordatorios automáticos por cada vencimiento. Puedes dejar de recibirlos cuando quieras: en los correos, con el enlace "No quiero recibir estos avisos"; en los avisos automáticos por WhatsApp, respondiendo BAJA; o pidiéndolo en recepción. Si otro socio del gimnasio usa el mismo número de WhatsApp, dejarán de llegarle a los dos. Lo que respondas se revisa solo para saber si pediste la baja, y no se guarda.',
        ],
      },
      {
        titulo: 'Si tienes menos de 18 años',
        parrafos: [
          'Tu mamá, papá o tutor debe autorizar que el gimnasio guarde tus datos. Si los envías desde el QR o el enlace del gimnasio, le escribimos un correo para que responda. De esa persona se guardan su nombre, su RUT, su correo, qué es tuyo y la fecha en que respondió. Si se eliminan tus datos, esa constancia se conserva 5 años.',
        ],
      },
      {
        titulo: 'El cartel de ingreso',
        parrafos: [
          'Al marcar tu ingreso con el QR solo se pide tu RUT y se registra la fecha y la hora. Por tu privacidad, el cartel nunca muestra tu nombre ni tu estado de pago.',
        ],
      },
    ],
  };
}
