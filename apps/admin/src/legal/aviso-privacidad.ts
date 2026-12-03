import { VERSION_TERMINOS } from '@corexa/shared';
import type { DocumentoLegal } from './tipos';

/**
 * Aviso de privacidad para los socios de un gimnasio. El responsable es el gimnasio; COREXA es su
 * encargado (ver `terminosDeUso`). Se muestra desde el cartel QR de ingreso.
 */
export function avisoDePrivacidad(gimnasio: string): DocumentoLegal {
  return {
    titulo: `Aviso de privacidad de ${gimnasio}`,
    version: VERSION_TERMINOS,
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
          'Tu RUT, nombre y teléfono; si los entregaste, tu correo, fecha de nacimiento y sexo; tu plan y membresía; tus pagos; la fecha y hora de cada ingreso al gimnasio; y si aceptaste recibir avisos por WhatsApp o correo, y cuándo lo aceptaste.',
        ],
      },
      {
        titulo: 'Para qué los usa',
        parrafos: [
          [
            'Administrar tu membresía, tus pagos y tu ingreso al gimnasio.',
            'Avisarte cuando tu plan está por vencer o venció, solo si aceptaste recibir esos avisos.',
            'Cumplir obligaciones legales y atender tus solicitudes.',
          ],
        ],
      },
      {
        titulo: 'Con quién se comparten',
        parrafos: [
          'Con COREXA y con los proveedores que permiten que el sistema funcione (alojamiento, envío de correo y, si el gimnasio lo activa, WhatsApp). No se venden ni se ceden a terceros con fines comerciales. Solo se entregan a una autoridad si la ley lo exige.',
          'Esos proveedores pueden estar fuera de Chile; por ejemplo, el alojamiento está en Estados Unidos.',
        ],
      },
      {
        titulo: 'Cuánto tiempo',
        parrafos: [
          'Mientras seas socio y por el tiempo que la ley exija después. Cuando ya no sean necesarios, el gimnasio los elimina o los anonimiza.',
          'Si pides que se eliminen tus datos, el gimnasio borra tu RUT, nombre, teléfono, correo y consentimientos. Durante 7 días quedan guardados, apartados y sin uso, solo para poder deshacer un error; después se borran definitivamente. Las copias de seguridad del sistema pueden conservarlos hasta 3 días más, hasta que se renuevan. Los registros de pagos e ingresos se conservan sin tu identidad, porque el gimnasio debe mantenerlos por obligación contable y tributaria.',
        ],
      },
      {
        titulo: 'Tus derechos',
        parrafos: [
          'Puedes pedir acceso a tus datos, que se corrijan, que se eliminen, oponerte a algún uso, pedir una copia o que se bloqueen, según la Ley 21.719. Pídelo en la recepción del gimnasio, que es quien responde.',
          'Si crees que tus derechos no se respetaron, puedes reclamar ante la Agencia de Protección de Datos Personales.',
        ],
      },
      {
        titulo: 'Avisos por WhatsApp y correo',
        parrafos: [
          'Solo los recibes si diste tu permiso. Puedes retirarlo cuando quieras pidiéndolo en recepción.',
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
