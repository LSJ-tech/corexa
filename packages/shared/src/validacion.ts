import { z } from 'zod';

let configurado = false;

/**
 * Deja los mensajes de Zod en español. Se llama una vez al iniciar cada aplicación
 * (API, panel) para que backend y frontend muestren los mismos textos.
 */
export function configurarValidacion(): void {
  if (configurado) return;
  z.config(z.locales.es());
  configurado = true;
}
