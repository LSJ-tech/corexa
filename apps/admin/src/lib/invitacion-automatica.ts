import type { ResultadoInvitacion } from '@corexa/shared';

/**
 * Lo que se le dice a recepción tras pedir la invitación al cobro automático en el alta de un
 * socio. El alta ya quedó guardada: estos avisos solo cuentan qué pasó con el correo.
 */
export function avisoDeInvitacionEnAlta(resultado: ResultadoInvitacion): {
  texto: string;
  tipo: 'exito' | 'error';
} {
  switch (resultado) {
    case 'enviada':
      return {
        texto: 'Le enviamos la invitación al cobro automático por correo.',
        tipo: 'exito',
      };
    case 'fallida':
      return {
        texto:
          'El socio quedó registrado, pero no pudimos enviar la invitación. Puedes reenviarla desde su ficha.',
        tipo: 'error',
      };
    case 'sin_correo':
      return {
        texto:
          'El socio quedó registrado, pero no enviamos la invitación: no tiene un correo con consentimiento para recibir avisos.',
        tipo: 'error',
      };
    case 'ya_enviada_hoy':
      return { texto: 'Ya le enviaste la invitación hoy.', tipo: 'exito' };
    case 'no_disponible':
      return {
        texto:
          'El socio quedó registrado, pero no enviamos la invitación: el cobro automático no está disponible para su plan.',
        tipo: 'error',
      };
  }
}
