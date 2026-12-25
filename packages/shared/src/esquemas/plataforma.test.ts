import { describe, expect, it } from 'vitest';

import {
  esquemaAjustesPlataforma,
  esquemaDetalleGimnasioPlataforma,
  esquemaMiSuscripcion,
  esquemaPagoSuscripcion,
} from './plataforma.js';

// El panel y la API se despliegan por separado: el panel puede llegar antes.
describe('panel nuevo con una API anterior', () => {
  it('un pago sin enLinea se lee como registrado a mano', () => {
    const pago = esquemaPagoSuscripcion.parse({
      id: 'p1',
      tipo: 'mensualidad',
      monto: 39990,
      meses: 1,
      fechaPago: '2026-12-20',
      referencia: null,
      documento: null,
      vencimientoAnterior: null,
      vigenteHasta: '2027-01-25',
      anulado: false,
      motivoAnulacion: null,
      anuladoEn: null,
      creadoEn: '2026-12-20T12:00:00.000Z',
    });
    expect(pago.enLinea).toBe(false);
  });

  it('Mi suscripción sin los datos del pago en línea se lee sin el botón', () => {
    const datos = esquemaMiSuscripcion.parse({
      hoy: '2026-12-24',
      suscripcion: null,
      pagos: [
        {
          id: 'p1',
          monto: 39990,
          meses: 1,
          tipo: 'mensualidad',
          fechaPago: '2026-12-20',
          vigenteHasta: '2027-01-25',
        },
      ],
      ofertaPro: null,
      solicitudPlan: null,
      avisos: [],
      datosTransferencia: null,
    });
    expect(datos.pagos[0]?.enLinea).toBe(false);
    expect(datos.pagoEnLinea).toEqual({ puede: false, enRevision: false });
  });

  it('la ficha sin el último aviso se lee sin ninguno', () => {
    expect(esquemaDetalleGimnasioPlataforma.shape.ultimoAviso.parse(undefined)).toBeNull();
  });

  it('los ajustes sin los de avisos se leen apagados y sin correo', () => {
    const ajustes = esquemaAjustesPlataforma.parse({
      datosTransferencia: null,
      datosProveedor: null,
      diaCobro: 25,
    });
    expect(ajustes.avisosVencimiento).toBe(false);
    expect(ajustes.correoAlertas).toBeNull();
  });
});
