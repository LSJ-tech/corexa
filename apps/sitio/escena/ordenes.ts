// Lo que la página le pide a la escena. La escena puede estar en otro hilo, así
// que cada pedido también se puede mandar como un mensaje.

export interface Motor {
  ajustar(ancho: number, alto: number): void;
  /** En qué sección va la persona (ver `avance` en recorrido.ts). */
  avanzar(seccion: number): void;
  /** Puntero respecto del centro de la ventana, de -0,5 a 0,5. */
  apuntar(x: number, y: number): void;
  /** Falso con la pestaña oculta o lejos de los capítulos: deja de dibujar. */
  activar(activa: boolean): void;
}

export type Orden =
  | ['ajustar', number, number]
  | ['avanzar', number]
  | ['apuntar', number, number]
  | ['activar', boolean];

export function motorRemoto(enviar: (orden: Orden) => void): Motor {
  return {
    ajustar: (ancho, alto) => {
      enviar(['ajustar', ancho, alto]);
    },
    avanzar: (seccion) => {
      enviar(['avanzar', seccion]);
    },
    apuntar: (x, y) => {
      enviar(['apuntar', x, y]);
    },
    activar: (activa) => {
      enviar(['activar', activa]);
    },
  };
}

export function aplicar(motor: Motor, orden: Orden): void {
  switch (orden[0]) {
    case 'ajustar':
      motor.ajustar(orden[1], orden[2]);
      break;
    case 'avanzar':
      motor.avanzar(orden[1]);
      break;
    case 'apuntar':
      motor.apuntar(orden[1], orden[2]);
      break;
    case 'activar':
      motor.activar(orden[1]);
      break;
  }
}
