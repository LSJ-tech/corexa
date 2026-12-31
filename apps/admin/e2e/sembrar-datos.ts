import { calcularDigitoVerificador } from '@corexa/shared';
import { comoMigrador } from './sembrar-rescate';

/**
 * Fichas incompletas y envíos por revisar en un gimnasio propio de la prueba: se escriben directo
 * con el rol de migraciones, solo contra una base de tests. Todo es ficticio.
 */

const rutDe = (cuerpo: number) => `${String(cuerpo)}-${calcularDigitoVerificador(String(cuerpo))}`;

export const RUT = {
  ana: rutDe(42_000_001),
  luis: rutDe(42_000_002),
  marta: rutDe(42_000_003),
  marcela: rutDe(42_000_004),
  otraAna: rutDe(42_000_005),
  gemela: rutDe(42_000_006),
  /** Válido y con 9 cifras. */
  largo: rutDe(100_000_001),
};

const GIMNASIO = '(SELECT gimnasio_id FROM usuarios WHERE email = $1)';

/**
 * Ana sin RUT, teléfono ni plan; Luis completo; Marta sin plan; Pedro inactivo y sin RUT. Y tres
 * envíos, del más antiguo al más nuevo: Ana (dos veces), Luis (con otro teléfono) y Marcela, que
 * no está en Socios.
 */
export async function sembrarDatos(correoAdmin: string): Promise<void> {
  await comoMigrador(async (cliente) => {
    const socio = (
      rut: string | null,
      nombre: string,
      apellido: string,
      telefono: string | null,
      activo = true,
    ) =>
      cliente.query(
        `INSERT INTO socios (gimnasio_id, rut, rut_pendiente, nombre, apellido, telefono, activo)
         VALUES (${GIMNASIO}, coalesce($2, (generar_ruts_pendientes(1))[1]), $2::text IS NULL,
                 $3, $4, $5, $6)`,
        [correoAdmin, rut, nombre, apellido, telefono, activo],
      );
    await cliente.query(
      `INSERT INTO planes (gimnasio_id, nombre, precio, duracion_dias, duracion_meses)
       VALUES (${GIMNASIO}, 'Mensual', 25000, 30, 1)`,
      [correoAdmin],
    );
    await socio(null, 'Ana', 'Ejemplo', null);
    await socio(RUT.luis, 'Luis', 'Muestra', '+56933334444');
    await socio(RUT.marta, 'Marta', 'Ficticia', '+56955556666');
    await socio(null, 'Pedro', 'Inactivo', null, false);
  });
  await darPlan(correoAdmin, 'Luis');

  await enviarDatos(correoAdmin, {
    rut: RUT.ana,
    nombre: 'Ana',
    apellido: 'Ejemplo',
    telefono: '+56911112222',
    email: 'ana@ejemplo.cl',
    veces: 2,
    haceHoras: 3,
  });
  await enviarDatos(correoAdmin, {
    rut: RUT.luis,
    nombre: 'Luis',
    apellido: 'Muestra',
    telefono: '+56999998888',
    haceHoras: 2,
  });
  await enviarDatos(correoAdmin, {
    rut: RUT.marcela,
    nombre: 'Marcela',
    apellido: 'Desconocida',
    telefono: '+56977778888',
    haceHoras: 1,
  });
}

interface Envio {
  rut: string;
  nombre: string;
  apellido: string;
  telefono: string;
  email?: string;
  /** Sin ella, como los envíos anteriores a que se pidiera. */
  fechaNacimiento?: string;
  veces?: number;
  haceHoras?: number;
}

/** Como si el socio lo hubiera enviado desde el QR, pidiendo avisos por WhatsApp. */
export async function enviarDatos(correoAdmin: string, envio: Envio): Promise<void> {
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `INSERT INTO envios_datos (gimnasio_id, rut, nombre, apellido, telefono, email,
                                 acepta_whatsapp, acepta_correo, veces, enviado_en,
                                 fecha_nacimiento)
       VALUES (${GIMNASIO}, $2, $3, $4, $5, $6, true, false, $7, now() - make_interval(hours => $8),
               $9)`,
      [
        correoAdmin,
        envio.rut,
        envio.nombre,
        envio.apellido,
        envio.telefono,
        envio.email ?? null,
        envio.veces ?? 1,
        envio.haceHoras ?? 0,
        envio.fechaNacimiento ?? null,
      ],
    );
  });
}

/**
 * El socio envió sus datos aceptando el correo y después pidió no recibirlos: la ficha queda con
 * el mismo correo y la baja.
 */
export async function darBajaCorreoTrasEnviar(
  correoAdmin: string,
  nombre: string,
  email: string,
): Promise<void> {
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `UPDATE socios SET email = $3, correo_baja_en = now()
        WHERE gimnasio_id = ${GIMNASIO} AND nombre = $2`,
      [correoAdmin, nombre, email],
    );
    await cliente.query(
      `UPDATE envios_datos SET email = $3, acepta_correo = true
        WHERE gimnasio_id = ${GIMNASIO} AND nombre = $2`,
      [correoAdmin, nombre, email],
    );
  });
}

/** Esa ficha queda con el teléfono y respondió BAJA ahora, después de los envíos sembrados. */
export async function darBajaWhatsapp(
  correoAdmin: string,
  nombre: string,
  telefono: string,
): Promise<void> {
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `UPDATE socios SET telefono = $3, whatsapp_baja_en = now()
        WHERE gimnasio_id = ${GIMNASIO} AND nombre = $2`,
      [correoAdmin, nombre, telefono],
    );
  });
}

/** Le anota el teléfono a una ficha que no lo tenía. */
export async function ponerTelefono(
  correoAdmin: string,
  nombre: string,
  telefono: string,
): Promise<void> {
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `UPDATE socios SET telefono = $3 WHERE gimnasio_id = ${GIMNASIO} AND nombre = $2`,
      [correoAdmin, nombre, telefono],
    );
  });
}

/** La ficha ya aceptó WhatsApp, con el texto anterior al permiso de rescate. */
export async function permisoAntiguo(correoAdmin: string, nombre: string): Promise<void> {
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `UPDATE socios SET acepta_whatsapp = true, acepta_whatsapp_en = '2026-01-05T16:00:00Z'
        WHERE gimnasio_id = ${GIMNASIO} AND nombre = $2`,
      [correoAdmin, nombre],
    );
  });
}

/** El socio lo vuelve a enviar mientras recepción lo mira. */
export async function reenviar(correoAdmin: string, rut: string): Promise<void> {
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `UPDATE envios_datos SET veces = veces + 1 WHERE gimnasio_id = ${GIMNASIO} AND rut = $2`,
      [correoAdmin, rut],
    );
  });
}

/** Otra persona del equipo ya lo revisó. */
export async function yaRevisado(correoAdmin: string, rut: string): Promise<void> {
  await comoMigrador(async (cliente) => {
    await cliente.query(`DELETE FROM envios_datos WHERE gimnasio_id = ${GIMNASIO} AND rut = $2`, [
      correoAdmin,
      rut,
    ]);
  });
}

export async function darPlan(correoAdmin: string, nombre: string): Promise<void> {
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `INSERT INTO membresias (gimnasio_id, socio_id, plan_id, inicio, vencimiento, creado_por)
       SELECT s.gimnasio_id, s.id, p.id, current_date - 10, current_date + 40, u.id
         FROM usuarios u
         JOIN socios s ON s.gimnasio_id = u.gimnasio_id AND s.nombre = $2
         JOIN planes p ON p.gimnasio_id = u.gimnasio_id
        WHERE u.email = $1`,
      [correoAdmin, nombre],
    );
  });
}

/** Lo que quedó en la ficha, para comprobar lo que no se ve en pantalla. */
export async function fichaGuardada(correoAdmin: string, nombre: string) {
  let ficha: unknown = null;
  await comoMigrador(async (cliente) => {
    const { rows } = await cliente.query(
      `SELECT telefono, acepta_whatsapp AS whatsapp FROM socios
        WHERE gimnasio_id = ${GIMNASIO} AND nombre = $2`,
      [correoAdmin, nombre],
    );
    ficha = rows[0];
  });
  return ficha;
}
