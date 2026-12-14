import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * La firma `x-signature` de los avisos de Mercado Pago (`ts=<ts>,v1=<hmac>`): HMAC-SHA256 en
 * hexadecimal del manifiesto `id:<dataId>;request-id:<requestId>;ts:<ts>;`, con el secreto de la
 * aplicación. Un `dataId` alfanumérico va en minúsculas y, como pide Mercado Pago, lo que el aviso
 * no trae (`x-request-id` vacío) se quita del manifiesto.
 */
export function verificarFirma(p: {
  cabeceraFirma: string;
  requestId: string;
  dataId: string;
  secreto: string;
}): boolean {
  const partes = new Map(
    p.cabeceraFirma.split(',').map((parte) => {
      const [clave = '', valor = ''] = parte.split('=', 2);
      return [clave.trim(), valor.trim()];
    }),
  );
  const ts = partes.get('ts');
  const firma = partes.get('v1');
  if (!ts || !firma || !/^[0-9a-f]{64}$/i.test(firma)) return false;
  const solicitud = p.requestId === '' ? '' : `request-id:${p.requestId};`;
  const manifiesto = `id:${p.dataId.toLowerCase()};${solicitud}ts:${ts};`;
  const esperada = createHmac('sha256', p.secreto).update(manifiesto).digest();
  return timingSafeEqual(esperada, Buffer.from(firma, 'hex'));
}
