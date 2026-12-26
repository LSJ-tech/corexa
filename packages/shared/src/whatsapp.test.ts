import { describe, expect, it } from 'vitest';
import { parsearFechaISO, type FechaISO } from './fechas.js';
import {
  enlaceWhatsapp,
  PROBLEMAS_WHATSAPP,
  TEXTO_PROBLEMA_WHATSAPP,
  textoWhatsappCarnet,
  textoWhatsappManual,
  textoWhatsappRescate,
} from './whatsapp.js';

const vencimiento = parsearFechaISO('2026-12-05') as FechaISO;
const datos = { nombre: 'Camila', gimnasio: 'Gimnasio Cosmos', vencimiento };

describe('textoWhatsappManual', () => {
  it('arma el texto de plan vencido', () => {
    expect(textoWhatsappManual('plan_vencido', datos)).toBe(
      'Hola Camila, tu plan en Gimnasio Cosmos venció el 05-12-2026. Renuévalo para seguir entrenando sin problemas.',
    );
  });

  it('arma el texto de recordatorio al moroso', () => {
    expect(textoWhatsappManual('recordatorio_moroso', datos)).toBe(
      'Hola Camila, en Gimnasio Cosmos tenemos pendiente la renovación de tu plan, vencido el 05-12-2026. Si ya pagaste, ignora este mensaje.',
    );
  });

  it('el texto manual de WhatsApp incluye el enlace cuando se entrega', () => {
    const urlPago = 'https://app.example.com/pagar/abc';

    for (const tipo of ['plan_vencido', 'recordatorio_moroso'] as const) {
      const sinEnlace = textoWhatsappManual(tipo, datos);
      expect(textoWhatsappManual(tipo, { ...datos, urlPago })).toBe(
        `${sinEnlace}\nPuedes pagar aquí: ${urlPago}`,
      );
      expect(textoWhatsappManual(tipo, { ...datos, urlPago: undefined })).toBe(sinEnlace);
    }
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
  it('cada problema dice qué hacer y que el aviso sale por correo', () => {
    expect(Object.keys(TEXTO_PROBLEMA_WHATSAPP)).toEqual([...PROBLEMAS_WHATSAPP]);
    for (const problema of PROBLEMAS_WHATSAPP) {
      expect(problema.length).toBeLessThanOrEqual(40);
      expect(TEXTO_PROBLEMA_WHATSAPP[problema]).toContain('salen por correo');
    }
  });
});
