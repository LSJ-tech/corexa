import { AVISO_SOLICITUD, textoPlantilla } from '@corexa/shared';
import { describe, expect, it, vi } from 'vitest';
import { armarCorreoDeAviso } from '../../src/modules/avisos/texto-correo.js';
import { rolesQueResuelven } from '../../src/modules/avisos/notificar.js';
import { bajaDeCorreo } from '../../src/modules/avisos-correo/enlace.js';
import type { MensajeSaliente } from '../../src/modules/mensajeria/canal.js';
import { boton, fechaGrande, paginaCorreo, parrafo } from '../../src/modules/mensajeria/diseno.js';
import { htmlDePlantilla } from '../../src/modules/mensajeria/plantillas-correo.js';
import { ResendCorreo } from '../../src/modules/mensajeria/resend.js';

const PANEL = 'https://app.example.com';

/** Datos que NUNCA deben aparecer: el aviso se ve con el celular bloqueado. */
const DATOS_DEL_SOCIO = [
  'Camila Fuentes',
  'Fuentes',
  '12.345.678-5',
  '12345678-5',
  '$25.000',
  '25.000',
];

function textosDelAviso(): string[] {
  const correo = armarCorreoDeAviso(PANEL);
  return [correo.asunto, correo.texto, correo.html, ...Object.values(AVISO_SOLICITUD)];
}

describe('lo que dicen el aviso y el correo', () => {
  it('no llevan nombre, monto, RUT ni motivo de nadie', () => {
    const todo = textosDelAviso().join('\n');
    for (const dato of DATOS_DEL_SOCIO) expect(todo).not.toContain(dato);
    expect(todo).not.toMatch(/\$\s?\d/);
    expect(todo).not.toMatch(/\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]/);
    expect(todo.toLowerCase()).not.toMatch(/pago\s+de|anular|anulación|motivo/);
  });

  it('el correo lleva un enlace a la bandeja y nada más del panel', () => {
    const correo = armarCorreoDeAviso(PANEL);
    expect(correo.texto).toContain(`${PANEL}/solicitudes`);
    expect(correo.html).toContain(`href="${PANEL}/solicitudes"`);
    expect(correo.asunto).toBe('Hay una solicitud por aprobar');
  });

  it('la función no recibe datos de socios: solo la dirección del panel', () => {
    expect(armarCorreoDeAviso).toHaveLength(1);
  });
});

describe('quién puede resolver cada tipo de solicitud', () => {
  it('hoy son el administrador y el staff, nunca el entrenador', () => {
    expect(rolesQueResuelven('anular_pago').sort()).toEqual(['admin', 'staff']);
    expect(rolesQueResuelven('autorizar_ingreso').sort()).toEqual(['admin', 'staff']);
  });
});

const URL_PAGO = `${PANEL}/pagar/codigo-de-prueba`;
const VARIABLES = ['Camila', 'Gimnasio Cosmos', '02-12-2026'];

/** El correo de cada aviso tal como salía antes de existir el botón. */
const AVISOS_DE_HOY = [
  [
    'aviso_vencimiento',
    'Tu plan está por vencer',
    'Renueva a tiempo y sigue entrenando.',
    'Tu plan vence este día',
    'amarillo',
  ],
  [
    'plan_vencido',
    'Tu plan venció',
    'Renuévalo para seguir entrenando.',
    'Tu plan venció este día',
    'naranjo',
  ],
  [
    'recordatorio_moroso',
    'Tu renovación está pendiente',
    'Pasa por recepción para ponerte al día.',
    'Tu plan venció este día',
    'naranjo',
  ],
] as const;

/** Un `fetch` que acepta todo y guarda los cuerpos enviados. Ningún test sale a internet. */
function proveedorFalso() {
  const cuerpos: string[] = [];
  const buscar = vi.fn<typeof fetch>((_url, opciones) => {
    cuerpos.push(typeof opciones?.body === 'string' ? opciones.body : '');
    const respuesta = { id: 'correo-1', messages: [{ id: 'wamid.1' }] };
    return Promise.resolve(new Response(JSON.stringify(respuesta), { status: 200 }));
  });
  return { buscar, cuerpos };
}

const mensaje: MensajeSaliente = {
  destino: 'camila@example.com',
  plantilla: 'plan_vencido',
  variables: VARIABLES,
  gimnasio: 'Gimnasio Cosmos',
  claveIdempotencia: 'clave-1',
};

describe('botón de pago en los avisos', () => {
  it('el correo de aviso con urlPago trae el botón y sin urlPago es idéntico al de hoy', async () => {
    for (const [nombre, titular, bajada, rotulo, tono] of AVISOS_DE_HOY) {
      const fecha = fechaGrande({ fecha: '02-12-2026', rotulo, tono });
      const texto = parrafo(textoPlantilla(nombre, VARIABLES));
      const deHoy = paginaCorreo({ gimnasio: 'Gimnasio Cosmos', titular, bajada }, [fecha, texto]);
      expect(htmlDePlantilla(nombre, VARIABLES)).toBe(deHoy);
      expect(htmlDePlantilla(nombre, VARIABLES, 'Gimnasio Cosmos', undefined)).toBe(deHoy);

      const conBoton = htmlDePlantilla(nombre, VARIABLES, 'Gimnasio Cosmos', URL_PAGO);
      const pagar = boton('Pagar en línea', URL_PAGO);
      expect(conBoton).toContain(pagar);
      expect(conBoton.indexOf(pagar)).toBeGreaterThan(conBoton.indexOf(fecha));
      expect(conBoton.indexOf(pagar)).toBeLessThan(conBoton.indexOf(texto));
    }

    // Por Resend: el enlace llega al HTML y el texto plano no cambia.
    const { buscar, cuerpos } = proveedorFalso();
    const correo = new ResendCorreo({
      apiKey: 'clave-falsa',
      remitente: 'Corexa <avisos@example.com>',
      fetch: buscar,
    });
    await correo.enviar(mensaje);
    await correo.enviar({ ...mensaje, urlPago: URL_PAGO });
    const [sin, con] = cuerpos.map((cuerpo) => JSON.parse(cuerpo) as Record<string, string>);
    expect(sin?.html).not.toContain('Pagar en línea');
    expect(con?.html).toContain(`href="${URL_PAGO}"`);
    expect(con?.text).toBe(sin?.text);
  });

  it('al moroso con botón se le dice que puede pagar en línea; sin botón, que pase por recepción', () => {
    const enRecepcion = 'Pasa por recepción para ponerte al día.';
    const enLinea = 'Puedes ponerte al día en línea o en recepción.';

    const sinBoton = htmlDePlantilla('recordatorio_moroso', VARIABLES, 'Gimnasio Cosmos');
    expect(sinBoton).toContain(enRecepcion);
    expect(sinBoton).not.toContain(enLinea);

    const conBoton = htmlDePlantilla('recordatorio_moroso', VARIABLES, 'Gimnasio Cosmos', URL_PAGO);
    expect(conBoton).toContain(enLinea);
    expect(conBoton).not.toContain(enRecepcion);
  });

  it('pago_recibido nunca lleva botón', () => {
    const variables = ['Camila', '$25.000', '29-12-2026'];
    const html = htmlDePlantilla('pago_recibido', variables, 'Gimnasio Cosmos', URL_PAGO);

    expect(html).toBe(htmlDePlantilla('pago_recibido', variables, 'Gimnasio Cosmos'));
    expect(html).not.toContain('Pagar en línea');
    expect(html).not.toContain(URL_PAGO);
  });
});

describe('enlace para dejar de recibir correos', () => {
  const config = { APP_URL: 'https://app.ejemplo.cl', API_URL: 'https://api.ejemplo.cl' };
  const datos = { gimnasio: 'Gimnasio Ejemplo', codigoAvisos: 'codigo-de-prueba' };

  it('arma la página del panel y el clic de la API', () => {
    expect(bajaDeCorreo(config, datos)).toEqual({
      gimnasio: 'Gimnasio Ejemplo',
      pagina: 'https://app.ejemplo.cl/avisos-correo/codigo-de-prueba',
      unClic: 'https://api.ejemplo.cl/v1/avisos-correo/codigo-de-prueba/baja',
    });
  });

  it('con la API en http no hay clic: los programas de correo exigen https', () => {
    const baja = bajaDeCorreo({ ...config, API_URL: 'http://localhost:3001' }, datos);
    expect(baja).not.toHaveProperty('unClic');
    expect(baja.pagina).toBe('https://app.ejemplo.cl/avisos-correo/codigo-de-prueba');
  });

  it('las cuatro plantillas lo llevan al pie', () => {
    const baja = bajaDeCorreo(config, datos);
    const nombres = [...AVISOS_DE_HOY.map(([nombre]) => nombre), 'pago_recibido' as const];
    for (const nombre of nombres) {
      const html = htmlDePlantilla(nombre, VARIABLES, 'Gimnasio Cosmos', undefined, baja);
      expect(html).toContain('Te llega este correo porque tienes un plan en Gimnasio Ejemplo.');
      expect(html).toContain(`href="${baja.pagina}"`);
      expect(html).toContain('>No quiero recibir estos avisos</a>');
      expect(htmlDePlantilla(nombre, VARIABLES, 'Gimnasio Cosmos')).not.toContain(
        'No quiero recibir',
      );
    }
  });
});
