import type { DocumentoLegal } from '../../admin/src/legal/tipos.ts';

/** Quién presta el servicio y cómo escribirle. Llegan al construir: nunca van en el repositorio. */
export interface DatosPublicos {
  proveedor: string;
  correo: string;
}

/** Cambia con cada cambio de estos dos textos (se muestra al comienzo de la página). */
export const VERSION_PAGINAS = '2026-12-28';

/**
 * Política de privacidad de COREXA, para cualquiera. No reemplaza al aviso de privacidad que cada
 * gimnasio da a sus socios (`apps/admin/src/legal/aviso-privacidad.ts`).
 */
export function politicaDePrivacidad({ proveedor, correo }: DatosPublicos): DocumentoLegal {
  return {
    titulo: 'Política de privacidad',
    version: VERSION_PAGINAS,
    secciones: [
      {
        titulo: 'A quién se aplica',
        parrafos: [
          'COREXA Gym es un software para administrar gimnasios. Esta política explica qué datos personales trata COREXA y para qué. Se aplica a las personas que usan el panel, a los socios de los gimnasios y a quienes visitan corexa.cl.',
          `COREXA lo presta ${proveedor}. Contacto: ${correo}.`,
        ],
      },
      {
        titulo: 'Si eres socio de un gimnasio',
        parrafos: [
          'Tu gimnasio es el responsable de tus datos y decide para qué se usan. COREXA los guarda y procesa por encargo del gimnasio, solo para prestarle el servicio.',
          'Según lo que registre tu gimnasio, pueden incluir tu nombre, RUT, teléfono, correo, fecha de nacimiento y sexo; tu plan, tus pagos y tus ingresos; y los avisos que aceptaste recibir. Los entrega el gimnasio o los entregas tú. El detalle está en el aviso de privacidad de tu gimnasio, que puedes pedir en recepción.',
        ],
      },
      {
        titulo: 'Si trabajas en un gimnasio y usas el panel',
        parrafos: [
          'COREXA es responsable de los datos de tu cuenta, que entregan tú o el administrador de tu gimnasio:',
          [
            'Tu nombre, correo, rol y contraseña. La contraseña se guarda de forma que nadie puede leerla.',
            'Tus sesiones: fecha, dirección IP y navegador. Sirven para proteger tu cuenta.',
            'Las acciones importantes que haces en el panel, para saber quién cambió qué.',
            'Si activas los avisos en un aparato, los datos técnicos necesarios para enviártelos.',
          ],
          'Los usamos para cumplir el contrato con tu gimnasio y para proteger el sistema, que es nuestro interés legítimo. Los avisos en tu celular o computador dependen de tu permiso, y puedes quitarlo cuando quieras.',
          'De cada gimnasio se guardan también su nombre, teléfono, RUT y pagos a COREXA, y quién aceptó los términos.',
        ],
      },
      {
        titulo: 'Si visitas corexa.cl',
        parrafos: [
          'La página no usa cookies ni guarda lo que escribes. El formulario solo abre WhatsApp con tu mensaje. Si nos escribes, usamos tu número y tu mensaje para responderte.',
        ],
      },
      {
        titulo: 'Si el gimnasio conecta Mercado Pago o WhatsApp',
        parrafos: [
          'El administrador puede conectar la cuenta de Mercado Pago o de WhatsApp Business de su gimnasio. COREXA guarda los identificadores de esa cuenta y una clave cifrada, y los usa solo para lo que el administrador autorizó: crear cobros y confirmar pagos, o enviar avisos y saber si llegaron.',
          'COREXA no recibe la contraseña de Mercado Pago ni de Facebook, no ve los datos de las tarjetas y no guarda las conversaciones de WhatsApp. No usa los datos recibidos de Meta para publicidad, y no los vende. El administrador puede desconectar la cuenta desde el panel, y COREXA borra la clave.',
        ],
      },
      {
        titulo: 'Con quién se comparten',
        parrafos: [
          'COREXA no vende datos personales. Los comparte solo con los proveedores que necesita para funcionar:',
          [
            'Render: alojamiento y base de datos, en Estados Unidos.',
            'Resend: envío de correos.',
            'Cloudflare: dominio y red.',
            'Mercado Pago: pagos en línea, cuando se usan.',
            'Meta: avisos por WhatsApp, cuando el gimnasio los activa.',
          ],
          'Algunos datos pueden procesarse fuera de Chile. Render y Resend los tratan bajo contratos que los obligan a protegerlos; Mercado Pago y Meta, según sus propias condiciones. También se entregan a una autoridad cuando la ley lo exige.',
        ],
      },
      {
        titulo: 'Cookies y datos en tu aparato',
        parrafos: [
          'El panel usa solo las cookies necesarias para mantener la sesión iniciada y para reconocer la tablet de ingreso del gimnasio. No usa cookies de publicidad.',
          'Si marcas tu ingreso con el cartel del gimnasio y pides recordar tu RUT, queda guardado en tu celular hasta que lo borres.',
        ],
      },
      {
        titulo: 'Cuánto tiempo se guardan',
        parrafos: [
          [
            'Los datos de los socios: mientras el gimnasio los necesite, según lo que explica su aviso de privacidad.',
            'El correo que un socio escribe para el cobro automático: hasta 90 días después de que se cancele.',
            'Las cuentas del panel: mientras el gimnasio use COREXA y hasta 2 años después.',
            'El registro de acciones en el panel: 2 años.',
            'Las sesiones, con su dirección IP: 6 meses.',
          ],
        ],
      },
      {
        titulo: 'Seguridad',
        parrafos: [
          'Cada gimnasio solo accede a sus propios datos. La conexión es cifrada, las claves de las cuentas conectadas se guardan cifradas y los cambios importantes quedan registrados. Cuando COREXA entra a la cuenta de un gimnasio para dar soporte, ese acceso queda registrado y dura como máximo 8 horas.',
        ],
      },
      {
        titulo: 'Tus derechos',
        parrafos: [
          'Puedes pedir acceso a tus datos, que se corrijan o que se eliminen, y los demás derechos que te dan las leyes chilenas de protección de datos personales. También puedes oponerte a un uso, pedir una copia de tus datos para llevarlos a otro servicio y retirar los permisos que diste. Retirarlos no afecta lo que se hizo antes.',
          `Si eres socio, pídelo a tu gimnasio. Si usas el panel, escribe a ${correo}. En corexa.cl/eliminar-datos se explica cómo pedir la eliminación.`,
          'Si no te respondemos o no estás de acuerdo con la respuesta, puedes reclamar ante los tribunales de justicia y, desde que entre en funciones, ante la Agencia de Protección de Datos Personales.',
        ],
      },
      {
        titulo: 'Cambios',
        parrafos: [
          'Si esta política cambia, la nueva versión se publicará en esta página con su fecha. Si necesitas una versión anterior, pídela por correo.',
        ],
      },
    ],
  };
}

/** Cómo pedir que se eliminen los datos. Meta exige una dirección pública con esto. */
export function eliminarDatos({ correo }: DatosPublicos): DocumentoLegal {
  return {
    titulo: 'Eliminar tus datos',
    version: VERSION_PAGINAS,
    secciones: [
      {
        titulo: 'Si eres socio de un gimnasio',
        parrafos: [
          'Pídelo en la recepción de tu gimnasio, que es el responsable de tus datos. El gimnasio borra tu RUT, nombre, teléfono, correo y permisos. Durante 7 días quedan apartados y sin uso, solo para poder deshacer un error, y después se borran definitivamente. Las copias de seguridad pueden conservarlos hasta 3 días más.',
          'Los registros de pagos e ingresos se conservan sin tu identidad. Si nos escribes a nosotros, enviaremos tu solicitud a tu gimnasio.',
        ],
      },
      {
        titulo: 'Si usas el panel',
        parrafos: [
          'Pide al administrador de tu gimnasio que desactive tu cuenta: dejarás de tener acceso de inmediato.',
          `Para pedir que se eliminen tus datos, escribe a ${correo} desde el correo de tu cuenta. Te responderemos dentro de 2 días hábiles y, si corresponde eliminarlos, lo haremos dentro de 30 días.`,
          'Si registraste pagos u otras acciones, conservaremos tu nombre en ellas, porque el gimnasio necesita saber quién las hizo. Tu correo, tu contraseña y tus sesiones se borran.',
        ],
      },
      {
        titulo: 'Si administras un gimnasio',
        parrafos: [
          `Al terminar el servicio tienes 30 días para descargar los datos desde el panel. Después eliminamos los de tus socios dentro de los 30 días siguientes, o antes si lo pides por escrito a ${correo}, salvo lo que la ley obligue a conservar.`,
        ],
      },
      {
        titulo: 'Si conectaste WhatsApp',
        parrafos: [
          'En el panel, entra a Configuración, busca «WhatsApp del gimnasio» y elige «Desconectar». COREXA deja de usar la cuenta y borra la clave. También puedes quitar el permiso a COREXA desde la configuración de tu empresa en Meta. Los avisos ya enviados quedan en el historial del gimnasio.',
        ],
      },
    ],
  };
}

/** Cómo aparece quien presta el servicio en los términos públicos: sin RUT ni domicilio. */
export function proveedorEnTerminos({ proveedor, correo }: DatosPublicos): string {
  return `${proveedor}. Contacto: ${correo}. Su RUT y su domicilio aparecen en los términos que acepta cada gimnasio dentro del panel.`;
}
