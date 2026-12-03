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
        ],
      },
      {
        titulo: '4. Precio y pago',
        parrafos: [
          'El servicio se paga con una suscripción mensual según el plan acordado con el gimnasio, por transferencia bancaria. El gimnasio avisa su pago desde el panel, y COREXA lo registra al verlo en su cuenta.',
          'Si el pago se atrasa más de 7 días, COREXA puede suspender el acceso. La suspensión no borra datos: el acceso se reactiva al regularizar el pago.',
        ],
      },
      {
        titulo: '5. Datos de los socios: quién es quién',
        parrafos: [
          'El gimnasio es el responsable de los datos personales de sus socios: decide para qué y cómo se usan. COREXA es su encargado: los trata solo por cuenta del gimnasio, para prestarle el servicio, y no los usa para ningún otro fin, no los vende ni los cede.',
          'Las personas que acceden a los datos en COREXA están obligadas a mantener reserva. COREXA aplica medidas de seguridad: cada gimnasio solo accede a sus propios datos, las contraseñas se guardan cifradas, la conexión es cifrada y los cambios importantes quedan registrados en una bitácora de auditoría.',
        ],
      },
      {
        titulo: '6. Datos que se tratan',
        parrafos: [
          'De los socios: RUT, nombre, teléfono y, si el gimnasio los registra, correo, fecha de nacimiento y sexo; plan y membresía, pagos, fechas y horas de ingreso, y los consentimientos de contacto con su fecha.',
          'Del personal del gimnasio: nombre, correo, rol y registro de sus sesiones y acciones.',
          'El gimnasio debe registrar solo los datos que necesita y mantenerlos al día.',
        ],
      },
      {
        titulo: '7. Proveedores y datos fuera de Chile',
        parrafos: [
          'Para prestar el servicio, COREXA usa proveedores de infraestructura: alojamiento y base de datos (Render, en Estados Unidos), envío de correo (Resend), dominio y red (Cloudflare) y, si el gimnasio activa el envío por WhatsApp, Meta. Por eso los datos pueden almacenarse o procesarse fuera de Chile.',
          'COREXA elige proveedores con medidas de seguridad adecuadas y avisará al gimnasio si cambia alguno de ellos de forma relevante.',
        ],
      },
      {
        titulo: '8. Acceso de soporte',
        parrafos: [
          'Para ayudar al gimnasio, quien presta el servicio puede entrar a su cuenta con un usuario llamado «Soporte COREXA». Ese acceso queda registrado, dura como máximo 8 horas y el administrador lo ve en su lista de usuarios.',
        ],
      },
      {
        titulo: '9. Incidentes de seguridad',
        parrafos: [
          'Si COREXA detecta un incidente que afecte datos de los socios del gimnasio, se lo informará sin demora injustificada y, cuando sea posible, dentro de 72 horas, con lo que se sepa y las medidas tomadas, para que el gimnasio cumpla con sus propias obligaciones.',
        ],
      },
      {
        titulo: '10. Derechos de los socios',
        parrafos: [
          'Los socios pueden pedir al gimnasio acceso, rectificación, supresión, oposición, portabilidad y bloqueo de sus datos. El gimnasio los atiende, y COREXA lo ayuda con las herramientas del panel, como corregir o exportar los datos de un socio. Si un socio se dirige directamente a COREXA, se le derivará al gimnasio.',
        ],
      },
      {
        titulo: '11. Término del servicio y devolución de datos',
        parrafos: [
          'El gimnasio puede dejar de usar COREXA cuando quiera. Mientras tenga acceso, puede exportar sus datos desde el panel. A solicitud escrita del gimnasio, COREXA elimina los datos de sus socios dentro de 30 días, salvo lo que la ley obligue a conservar. Las copias de respaldo del proveedor de alojamiento se eliminan según el ciclo de ese proveedor.',
        ],
      },
      {
        titulo: '12. Responsabilidad',
        parrafos: [
          'La responsabilidad total de COREXA frente al gimnasio por cualquier causa se limita a lo que el gimnasio pagó por el servicio en los 12 meses anteriores al hecho, salvo dolo o culpa grave, o lo que la ley no permita limitar. COREXA no responde por lucro cesante ni por decisiones que el gimnasio tome con la información del sistema.',
        ],
      },
      {
        titulo: '13. Cambios y ley aplicable',
        parrafos: [
          'Si estos términos cambian, el administrador deberá aceptar la nueva versión para seguir usando el panel. Se rigen por las leyes de Chile y cualquier conflicto se somete a sus tribunales ordinarios de justicia.',
        ],
      },
    ],
  };
}
