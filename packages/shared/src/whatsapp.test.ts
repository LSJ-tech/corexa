import { describe, expect, it } from 'vitest';
import {
  enlaceWhatsapp,
  PROBLEMAS_WHATSAPP,
  TEXTO_PROBLEMA_WHATSAPP,
  textoWhatsappCarnet,
  textoWhatsappManual,
  textoWhatsappRescate,
} from './whatsapp.js';

describe('textoWhatsappManual', () => {
  const manual = { nombre: 'Camila', gimnasio: 'Gimnasio Cosmos' };
  const texto =
    'Hola Camila, te escribimos de Gimnasio Cosmos: la renovación de tu plan sigue pendiente. ¿Necesitas ayuda para ponerte al día? Si ya pagaste, ignora este mensaje.';

  it('es un solo texto de refuerzo, distinto del correo', () => {
    expect(textoWhatsappManual(manual)).toBe(texto);
  });

  it('incluye el enlace de pago cuando se entrega', () => {
    const urlPago = 'https://app.example.com/pagar/abc';

    expect(textoWhatsappManual({ ...manual, urlPago })).toBe(
      `${texto}\nPuedes pagar aquí: ${urlPago}`,
    );
    expect(textoWhatsappManual({ ...manual, urlPago: undefined })).toBe(texto);
  });
});

describe('textoWhatsappRescate', () => {
  it('saluda sin mencionar días, plan ni deuda', () => {
    expect(textoWhatsappRescate({ nombre: 'Camila', gimnasio: 'Gimnasio Cosmos' })).toBe(
      'Hola Camila, te echamos de menos en Gimnasio Cosmos. ¿Todo bien? Si necesitas ayuda para retomar, cuéntanos. ¡Te esperamos!',
    );
  });
});

describe('textoWhatsappCarnet', () => {
  it('lleva el nombre, el gimnasio y el enlace', () => {
    const url = 'https://app.example.com/carnet/abc';
    expect(textoWhatsappCarnet({ nombre: 'Ana', gimnasio: 'Gimnasio Ejemplo', url })).toBe(
      `Hola Ana, este es tu carnet de Gimnasio Ejemplo: ${url}. Ábrelo y agrégalo a tu pantalla de inicio para mostrarlo en la entrada.`,
    );
  });
});

describe('enlaceWhatsapp', () => {
  it('quita el + del teléfono y codifica el texto', () => {
    expect(enlaceWhatsapp('+56912345678', 'Hola á')).toBe(
      'https://wa.me/56912345678?text=Hola%20%C3%A1',
    );
  });
});

describe('TEXTO_PROBLEMA_WHATSAPP', () => {
  it('cada problema dice qué hacer y que los correos siguen', () => {
    expect(Object.keys(TEXTO_PROBLEMA_WHATSAPP)).toEqual([...PROBLEMAS_WHATSAPP]);
    for (const problema of PROBLEMAS_WHATSAPP) {
      expect(problema.length).toBeLessThanOrEqual(40);
      expect(TEXTO_PROBLEMA_WHATSAPP[problema]).toContain('los correos siguen igual');
    }
  });
});
