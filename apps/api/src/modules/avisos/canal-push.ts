/** Dónde y cómo entregar un aviso: lo que entrega el navegador al suscribirse. */
export interface DestinoPush {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Texto fijo y genérico: nunca lleva datos de socios ni de dinero. */
export interface AvisoPush {
  titulo: string;
  cuerpo: string;
  /** Ruta del panel que se abre al tocar el aviso. */
  ruta: string;
  /** Avisos con la misma etiqueta se reemplazan entre sí. */
  etiqueta: string;
}

export interface OpcionesPush {
  /** Cuánto tiempo guarda el servicio de push el aviso si el aparato está apagado. */
  vigenciaSegundos: number;
  urgencia: 'normal' | 'high';
}

export type ResultadoPush = { ok: true } | { ok: false; caducada: boolean; error: string };

export interface CanalPush {
  modo: 'fake' | 'real' | 'apagado';
  /** Clave pública VAPID que usa el navegador para suscribirse; null si los avisos están apagados. */
  clavePublica: string | null;
  /** Nunca lanza: un fallo se devuelve como resultado. `caducada` = el aparato ya no existe. */
  enviar(destino: DestinoPush, aviso: AvisoPush, opciones: OpcionesPush): Promise<ResultadoPush>;
}
