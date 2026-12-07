// Se corre con: node --test apps/sitio/pruebas/*.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WHATSAPP_NUMBER, enlaceDeDemo, faltantes } from '../publico/js/demo.js';

test('pide los dos datos, y no acepta solo espacios', () => {
  assert.deepEqual(faltantes({ gimnasio: '   ', telefono: '' }), ['gimnasio', 'telefono']);
  assert.deepEqual(faltantes({ gimnasio: 'Cosmos', telefono: ' ' }), ['telefono']);
  assert.deepEqual(faltantes({ gimnasio: 'Cosmos', telefono: '+56 9 1234 5678' }), []);
});

test('arma el mensaje de WhatsApp con el gimnasio y el teléfono', () => {
  const url = new URL(enlaceDeDemo({ gimnasio: ' Cosmos ', telefono: '+56 9 1234 5678' }));
  assert.equal(url.origin + url.pathname, `https://wa.me/${WHATSAPP_NUMBER}`);
  assert.equal(
    url.searchParams.get('text'),
    'Hola, quiero pedir una demo de Corexa para mi gimnasio Cosmos. Mi WhatsApp es +56 9 1234 5678.',
  );
});

test('un nombre con & o # no corta el mensaje', () => {
  const url = new URL(enlaceDeDemo({ gimnasio: 'Fuerza & Co #1', telefono: '912345678' }));
  assert.match(url.searchParams.get('text'), /Fuerza & Co #1\./);
});

test('sin los datos no hay enlace', () => {
  assert.equal(enlaceDeDemo({ gimnasio: '', telefono: '912345678' }), null);
});
