/**
 * Textos legales de COREXA. Cada vez que cambia el texto de los términos o del acuerdo de
 * tratamiento de datos se cambia esta versión: el administrador del gimnasio vuelve a aceptarlos
 * y queda registrada la versión que aceptó.
 *
 * 2026-12-03: primera versión. 2026-12-03.2: aprobada tras la revisión legal; el aviso de
 * privacidad agrega la papelera de 7 días al eliminar los datos de un socio.
 *
 * 2026-12-27: pago en línea, cobro automático, avisos por WhatsApp, copias de seguridad, menores de 14
 * años, proveedores y término del servicio; corrige el reclamo ante la Agencia, que aún no funciona.
 */
export const VERSION_TERMINOS = '2026-12-27';

/**
 * Versión del aviso de privacidad de los socios. Es propia: cambiar solo el aviso no obliga a los
 * administradores a aceptar de nuevo los términos.
 *
 * 2026-12-28: el correo del cobro automático se borra 90 días después de cancelarlo.
 * 2026-12-30: los avisos del plan van por correo, con un enlace para dejar de recibirlos, y WhatsApp
 * manda a lo más dos recordatorios por vencimiento.
 * 2026-12-31: a un menor de 18 años lo autoriza su mamá, papá o tutor, y qué se guarda de esa persona.
 */
export const VERSION_AVISO_PRIVACIDAD = '2026-12-31';

/** Claves de `ajustes_plataforma` (las edita solo el superadmin). */
export const CLAVE_DATOS_PROVEEDOR = 'datos_proveedor';
