import { describe, expect, it } from 'vitest';
import { verificarFirma } from '../../src/modules/cobro-en-linea/firma.js';

/**
 * Vector calculado a mano, fuera del código que se prueba:
 * printf '%s' 'id:abc123def;request-id:req-0001;ts:1760000000;' |
 *   openssl dgst -sha256 -hmac 'secreto-de-prueba-webhook'
 */
const SECRETO = 'secreto-de-prueba-webhook';
const FIRMA = 'db0be3860994003c40a718731850f192c64035089bb82efa62b02c2a950c34df';
/** El mismo cálculo con el manifiesto `id:123456;ts:1760000000;` (aviso sin x-request-id). */
const FIRMA_SIN_REQUEST_ID = 'b56dfe79816ab14afabd9c69417a4adbd81129363e7ee8e167c2cb9b498e009f';

const base = {
  cabeceraFirma: `ts=1760000000,v1=${FIRMA}`,
  requestId: 'req-0001',
  dataId: 'abc123def',
  secreto: SECRETO,
};

describe('verificarFirma', () => {
  it('acepta el vector calculado a mano; el dataId alfanumérico se compara en minúsculas', () => {
    expect(verificarFirma(base)).toBe(true);
    expect(verificarFirma({ ...base, dataId: 'ABC123DEF' })).toBe(true);
    expect(verificarFirma({ ...base, cabeceraFirma: ` ts=1760000000 , v1=${FIRMA} ` })).toBe(true);
    expect(
      verificarFirma({
        ...base,
        cabeceraFirma: `ts=1760000000,v1=${FIRMA_SIN_REQUEST_ID}`,
        requestId: '',
        dataId: '123456',
      }),
    ).toBe(true);
  });

  it('rechaza otro secreto, otro pago, otra solicitud u otra hora', () => {
    expect(verificarFirma({ ...base, secreto: 'otro-secreto' })).toBe(false);
    expect(verificarFirma({ ...base, dataId: 'abc123deg' })).toBe(false);
    expect(verificarFirma({ ...base, requestId: 'req-0002' })).toBe(false);
    expect(verificarFirma({ ...base, cabeceraFirma: `ts=1760000001,v1=${FIRMA}` })).toBe(false);
  });

  it('rechaza cabeceras mal formadas sin lanzar error', () => {
    for (const cabeceraFirma of [
      '',
      'basura',
      `v1=${FIRMA}`,
      'ts=1760000000',
      'ts=1760000000,v1=',
      'ts=1760000000,v1=zz',
      `ts=1760000000,v1=${FIRMA.slice(2)}`,
      `ts=1760000000,v1=${FIRMA}00`,
    ]) {
      expect(verificarFirma({ ...base, cabeceraFirma })).toBe(false);
    }
  });
});
