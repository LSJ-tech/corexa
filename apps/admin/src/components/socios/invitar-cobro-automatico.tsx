'use client';

import { esquemaRespuestaInvitacion, type SocioDetalle } from '@corexa/shared';
import { useState } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { AlertaFormulario } from '@/components/ui/estados';
import { Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';

/**
 * Invitar al socio, por correo, a pagar de forma automática. El correo lleva a su página de pago:
 * ahí él mismo autoriza en Mercado Pago, así que mandarlo no cobra nada ni es su consentimiento. Se
 * puede enviar una vez al día; si el correo no sale, se puede volver a intentar. Solo aparece si la
 * opción está disponible para este socio (la API lo informa) y tiene correo con consentimiento.
 */
export function InvitarCobroAutomatico({ socio }: Readonly<{ socio: SocioDetalle }>) {
  const { avisar } = useAvisos();
  const [enviando, setEnviando] = useState(false);
  const [enviadaHoy, setEnviadaHoy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!socio.puedeInvitarCobroAutomatico) return null;

  async function enviar() {
    setEnviando(true);
    setError(null);
    try {
      const { resultado } = await pedir(`/v1/socios/${socio.id}/cobro-automatico/invitar`, {
        metodo: 'POST',
        cuerpo: {},
        esquema: esquemaRespuestaInvitacion,
      });
      if (resultado === 'enviada') {
        setEnviadaHoy(true);
        avisar('Invitación enviada.');
      } else {
        setError('No pudimos enviar el correo. Intenta de nuevo en un rato.');
      }
    } catch (error_) {
      setError(erroresDeApi(error_).general ?? 'No se pudo enviar la invitación.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Tarjeta>
      <h2 className="mb-1 text-base font-bold">Invitación al cobro automático</h2>
      <p className="mb-3 text-sm text-text-muted">
        Le enviamos un correo con el enlace a su página de pago. Ahí decide si activa el cobro
        automático y lo autoriza en Mercado Pago. Puedes enviarlo una vez al día.
      </p>
      {error !== null && (
        <div className="mb-3">
          <AlertaFormulario mensaje={error} />
        </div>
      )}
      {enviadaHoy ? (
        <output className="block text-sm font-medium text-estado-al-dia">
          Invitación enviada hoy a {socio.nombre}.
        </output>
      ) : (
        <Boton
          variante="secundario"
          className="w-full sm:w-auto"
          cargando={enviando}
          onClick={() => void enviar()}
        >
          Enviar invitación al cobro automático
        </Boton>
      )}
    </Tarjeta>
  );
}
