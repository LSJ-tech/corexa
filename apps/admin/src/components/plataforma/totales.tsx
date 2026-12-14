import { formatearPesos, type ResumenPlataforma } from '@corexa/shared';
import { plural } from './formato';

function Cifra({
  titulo,
  valor,
  nota,
  destacada = false,
}: Readonly<{ titulo: string; valor: string; nota: string; destacada?: boolean }>) {
  return (
    <div
      className={`flex flex-col gap-1 rounded-tarjeta border p-4 ${
        destacada ? 'border-brand-primary bg-brand-tinte' : 'border-borde bg-white'
      }`}
    >
      <span className="text-sm font-medium text-text-strong">{titulo}</span>
      <span className="cifras text-2xl font-bold tracking-tight text-text-titulo">{valor}</span>
      <span className="text-sm text-text-muted">{nota}</span>
    </div>
  );
}

/** Los números de tu negocio: lo que te pagan los gimnasios, no lo que ellos cobran. */
export function TotalesPlataforma({
  totales,
}: Readonly<{ totales: ResumenPlataforma['totales'] }>) {
  const conPedidos = totales.solicitudesPlanPorConfirmar > 0;
  return (
    <div
      className={`mb-5 grid grid-cols-2 gap-3 ${conPedidos ? 'lg:grid-cols-6' : 'lg:grid-cols-5'}`}
    >
      <Cifra
        destacada
        titulo="Ingreso mensual"
        valor={formatearPesos(totales.recurrenteMensual)}
        nota="Lo que pagan por mes los gimnasios al día o por vencer"
      />
      <Cifra
        titulo="Por cobrar este mes"
        valor={formatearPesos(totales.porCobrarEsteMes.monto)}
        nota={plural(totales.porCobrarEsteMes.cantidad, 'mensualidad', 'mensualidades')}
      />
      <Cifra
        titulo="Atrasado"
        valor={formatearPesos(totales.atrasadas.monto)}
        nota={plural(totales.atrasadas.cantidad, 'gimnasio', 'gimnasios')}
      />
      <Cifra
        titulo="En prueba"
        valor={String(totales.enPrueba)}
        nota={`${plural(totales.sinPago, 'sin pago', 'sin pago')} · ${plural(totales.suspendidos, 'suspendido', 'suspendidos')}`}
      />
      <Cifra
        titulo="Requieren atención"
        valor={String(totales.requierenAtencion)}
        nota={`de ${plural(totales.gimnasiosActivos, 'gimnasio activo', 'gimnasios activos')}`}
      />
      {conPedidos && (
        <Cifra
          destacada
          titulo="Pidieron Pro"
          valor={String(totales.solicitudesPlanPorConfirmar)}
          nota={`${totales.solicitudesPlanPorConfirmar === 1 ? 'espera' : 'esperan'} tu confirmación`}
        />
      )}
    </div>
  );
}
