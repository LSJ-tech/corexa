import { describe, expect, it } from 'vitest';
import { correoConQr, INSTRUCCIONES_QR } from '../../src/modules/asistencia/qr.js';
import { boton, carnet, nota, paginaCorreo } from '../../src/modules/mensajeria/diseno.js';

const ENLACE = 'https://panel.example.com/carnet/abcdefghijklmnopqrstuv';

const baja = {
  gimnasio: 'Gimnasio Ejemplo',
  pagina: 'https://panel.example.com/avisos-correo/codigo-de-prueba',
};

const datos = {
  baja,
  email: 'ana@example.com',
  codigo: 'A'.repeat(22),
  asunto: 'Tu código de acceso',
  parrafos: ['Hola Ana,', INSTRUCCIONES_QR],
  claveIdempotencia: 'clave',
  carnet: { gimnasio: 'Gimnasio Ejemplo', nombre: 'Ana Prueba', titular: 'T', bajada: 'B' },
};

const encabezado = { gimnasio: 'Gimnasio Ejemplo', titular: 'T', bajada: 'B' };
const tarjeta = carnet({ ...datos.carnet, idImagen: 'codigo-qr' });

describe('correoConQr', () => {
  it('sin enlace del carnet es el correo de siempre', async () => {
    const correo = await correoConQr(datos);

    expect(correo.texto).toBe(`Hola Ana,\n\n${INSTRUCCIONES_QR}`);
    expect(correo.html).toBe(paginaCorreo(encabezado, [tarjeta, nota(INSTRUCCIONES_QR)], baja));
    expect(correo.baja).toEqual(baja);
  });

  it('con enlace suma el botón y la dirección en el texto', async () => {
    const correo = await correoConQr({ ...datos, enlaceCarnet: ENLACE });

    expect(correo.texto).toBe(`Hola Ana,\n\n${INSTRUCCIONES_QR}\n\nAbrir mi carnet: ${ENLACE}`);
    expect(correo.html).toBe(
      paginaCorreo(
        encabezado,
        [tarjeta, boton('Abrir mi carnet', ENLACE), nota(INSTRUCCIONES_QR)],
        baja,
      ),
    );
  });
});
