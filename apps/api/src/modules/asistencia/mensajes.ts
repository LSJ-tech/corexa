import {
  formatearFecha,
  MENSAJES_INGRESO,
  type Asistencia,
  type FechaISO,
  type RespuestaTablet,
} from '@corexa/shared';

/**
 * Lo que muestra la pantalla de la entrada. La ve cualquiera que esté cerca: solo el
 * primer nombre, sin apellido, RUT ni montos, y nunca la palabra "moroso".
 */
export const NO_REGISTRADO: RespuestaTablet = {
  resultado: 'no_registrado',
  tono: 'gris',
  mensaje: 'No pudimos registrarte. Acércate a recepción.',
  repetido: false,
};

/** Con el bloqueo encendido: deuda, sin plan o inactivo reciben lo mismo, sin decir el motivo. */
export const NO_HABILITADO: RespuestaTablet = {
  resultado: 'no_habilitado',
  tono: 'rojo',
  mensaje: MENSAJES_INGRESO.tabletNoHabilitado,
  repetido: false,
};

export function mensajeDeIngreso(p: {
  nombre: string;
  estadoCobranza: Asistencia['estadoCobranza'];
  vencimiento: FechaISO | null;
  repetido: boolean;
}): RespuestaTablet {
  const [primerNombre = ''] = p.nombre.trim().split(/\s+/);
  const saludo = `¡Te damos la bienvenida, ${primerNombre}!`;
  const respuesta = (tono: 'verde' | 'ambar', aviso: string): RespuestaTablet => ({
    resultado: 'registrado',
    tono,
    mensaje: aviso === '' ? saludo : `${saludo} ${aviso}`,
    repetido: p.repetido,
  });

  switch (p.estadoCobranza) {
    case 'al_dia':
      return respuesta('verde', '');
    case 'por_vencer':
      return respuesta(
        'verde',
        p.vencimiento === null
          ? ''
          : `Tu plan vence el ${formatearFecha(p.vencimiento).slice(0, 5)}.`,
      );
    case 'vencido':
    case 'moroso':
      return respuesta('ambar', 'Tu plan está vencido; pasa por recepción para renovarlo.');
    default:
      return respuesta('ambar', 'Pasa por recepción.');
  }
}
