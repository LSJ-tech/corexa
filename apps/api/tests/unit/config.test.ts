import { describe, expect, it } from 'vitest';
import {
  cargarConfig,
  ErrorConfiguracion,
  limpiarSecretosDeArranque,
} from '../../src/config/env.js';
import { CLAVE_CIFRADO_PRUEBA, CONFIG_MINIMA } from '../apoyo/config.js';

describe('cargarConfig', () => {
  it('exige la base de datos y el secreto del JWT, y nombra lo que falta', () => {
    expect(() => cargarConfig({})).toThrow(ErrorConfiguracion);
    expect(() => cargarConfig({})).toThrow(/DATABASE_URL/);
    expect(() => cargarConfig({})).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('usa valores por defecto seguros para el resto', () => {
    expect(cargarConfig({ ...CONFIG_MINIMA, CORS_ORIGINS: undefined })).toMatchObject({
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: 4000,
      LOG_LEVEL: 'info',
      ACCESS_TOKEN_TTL: 900,
      REFRESH_TOKEN_TTL: 604_800,
      CORS_ORIGINS: ['http://localhost:3000'],
      TRUST_PROXY: 0,
    });
  });

  it('los límites por IP no se multiplican si no se pide', () => {
    expect(cargarConfig(CONFIG_MINIMA).FACTOR_LIMITES_AUTH).toBe(1);
  });

  it('solo con NODE_ENV=test se pueden multiplicar los límites por IP (E2E)', () => {
    const config = cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'test', FACTOR_LIMITES_AUTH: '10' });
    expect(config.FACTOR_LIMITES_AUTH).toBe(10);
  });

  it.each(['production', 'development', undefined])(
    'con NODE_ENV=%s se niega a arrancar con los límites multiplicados',
    (nodeEnv) => {
      expect(() =>
        cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: nodeEnv, FACTOR_LIMITES_AUTH: '10' }),
      ).toThrow(/FACTOR_LIMITES_AUTH/);
    },
  );

  it('convierte PORT a número', () => {
    expect(cargarConfig({ ...CONFIG_MINIMA, PORT: '8080' }).PORT).toBe(8080);
  });

  it.each([['0'], ['70000'], ['abc'], ['']])(
    'rechaza PORT=%j con un mensaje que nombra la variable',
    (valor) => {
      expect(() => cargarConfig({ ...CONFIG_MINIMA, PORT: valor })).toThrow(/PORT/);
    },
  );

  it('rechaza un NODE_ENV desconocido', () => {
    expect(() => cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'produccion' })).toThrow(/NODE_ENV/);
  });

  it('rechaza un secreto de JWT corto', () => {
    expect(() => cargarConfig({ ...CONFIG_MINIMA, JWT_ACCESS_SECRET: 'corto' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('rechaza una DATABASE_URL que no es de PostgreSQL', () => {
    expect(() =>
      cargarConfig({ ...CONFIG_MINIMA, DATABASE_URL: 'mysql://u:c@localhost/base' }),
    ).toThrow(/DATABASE_URL/);
  });

  it('lee varios orígenes CORS separados por coma', () => {
    expect(
      cargarConfig({
        ...CONFIG_MINIMA,
        CORS_ORIGINS: 'https://app.example.com, https://otro.example.com',
      }).CORS_ORIGINS,
    ).toEqual(['https://app.example.com', 'https://otro.example.com']);
  });

  it.each([['https://app.example.com/'], ['https://app.example.com/panel'], ['no-es-url']])(
    'rechaza el origen %j',
    (origen) => {
      expect(() => cargarConfig({ ...CONFIG_MINIMA, CORS_ORIGINS: origen })).toThrow(
        /CORS_ORIGINS/,
      );
    },
  );

  it('en producción exige orígenes https', () => {
    expect(() =>
      cargarConfig({
        ...CONFIG_MINIMA,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'http://app.example.com',
      }),
    ).toThrow(/https/);
    expect(cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'production' }).CORS_ORIGINS).toEqual([
      'https://panel.example.com',
    ]);
  });
});

describe('DATABASE_URL derivada (Render)', () => {
  const RENDER = {
    JWT_ACCESS_SECRET: CONFIG_MINIMA.JWT_ACCESS_SECRET,
    DATABASE_MIGRATION_URL: 'postgresql://duenio:secreto@db.interno:5432/corexa',
    DATABASE_APP_PASSWORD: 'clave',
  };

  it('deriva DATABASE_URL desde la URL de migraciones con el rol de la aplicación', () => {
    expect(cargarConfig(RENDER).DATABASE_URL).toBe(
      'postgresql://corexa_app:clave@db.interno:5432/corexa',
    );
  });

  it('codifica la clave derivada para que pg la lea tal cual', () => {
    const clave = 'a+b/c=@:%?#';
    const url = new URL(cargarConfig({ ...RENDER, DATABASE_APP_PASSWORD: clave }).DATABASE_URL);
    // pg-connection-string lee la clave así.
    expect(decodeURIComponent(url.password)).toBe(clave);
    expect(url.hostname).toBe('db.interno');
  });

  it('DATABASE_URL explícita tiene prioridad', () => {
    expect(cargarConfig({ ...RENDER, DATABASE_URL: CONFIG_MINIMA.DATABASE_URL }).DATABASE_URL).toBe(
      CONFIG_MINIMA.DATABASE_URL,
    );
  });

  it('sin DATABASE_URL ni las dos variables de Render, nombra DATABASE_URL', () => {
    expect(() =>
      cargarConfig({ JWT_ACCESS_SECRET: RENDER.JWT_ACCESS_SECRET, DATABASE_APP_PASSWORD: 'clave' }),
    ).toThrow(/DATABASE_URL/);
  });
});

describe('limpiarSecretosDeArranque', () => {
  it('borra del entorno la URL del dueño y las claves de arranque, y deja lo demás', () => {
    const entorno: NodeJS.ProcessEnv = {
      DATABASE_MIGRATION_URL: 'postgresql://duenio:secreto@db.interno:5432/corexa',
      DATABASE_APP_PASSWORD: 'clave',
      SUPERADMIN_EMAIL: 'admin@example.com',
      SUPERADMIN_PASSWORD_INICIAL: 'clave-inicial',
      SUPERADMIN_NOMBRE: 'Superadmin',
      DATABASE_URL: CONFIG_MINIMA.DATABASE_URL,
      JWT_ACCESS_SECRET: CONFIG_MINIMA.JWT_ACCESS_SECRET,
    };
    limpiarSecretosDeArranque(entorno);
    expect(Object.keys(entorno).sort()).toEqual(['DATABASE_URL', 'JWT_ACCESS_SECRET']);
  });
});

describe('mensajería y APP_URL', () => {
  const RESEND = {
    CORREO_MODO: 'real',
    RESEND_API_KEY: 're_clave_de_prueba',
    CORREO_REMITENTE: 'Corexa Gym <avisos@example.com>',
  };
  const WHATSAPP = {
    WHATSAPP_MODO: 'real',
    WHATSAPP_API_VERSION: 'v23.0',
    META_APP_ID: '100000000000001',
    META_APP_SECRET: 'secreto-de-prueba',
    WHATSAPP_AVISOS_CLAVE: 'clave-de-avisos-de-prueba',
    WHATSAPP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA,
  };

  it('el despliegue de producción actual, sin ninguna variable nueva, sigue arrancando', () => {
    // Las variables que hoy entrega render.yaml, más NODE_ENV (arrancar.sh) y PORT (Render).
    const config = cargarConfig({
      NODE_ENV: 'production',
      HOST: '0.0.0.0',
      PORT: '10000',
      TRUST_PROXY: '1',
      CORS_ORIGINS: 'https://corexa.devquad.cl',
      JWT_ACCESS_SECRET: CONFIG_MINIMA.JWT_ACCESS_SECRET,
      DATABASE_MIGRATION_URL: 'postgresql://duenio:secreto@db.interno:5432/corexa',
      DATABASE_APP_PASSWORD: 'clave',
      SUPERADMIN_EMAIL: 'admin@example.com',
      SUPERADMIN_PASSWORD_INICIAL: 'clave-inicial',
    });
    expect(config).toMatchObject({
      CORREO_MODO: 'fake',
      WHATSAPP_MODO: 'apagado',
      APP_URL: 'https://corexa.devquad.cl',
    });
    expect(config.CORREO_SOLO_A).toBeUndefined();
  });

  it('con las variables de render.yaml y las secretas sin valor, arranca sin enviar', () => {
    const config = cargarConfig({
      ...CONFIG_MINIMA,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://corexa.devquad.cl',
      APP_URL: 'https://corexa.devquad.cl',
      CORREO_REMITENTE: 'Corexa Gym <avisos@devquad.cl>',
      WHATSAPP_MODO: 'apagado',
      CORREO_MODO: '',
      RESEND_API_KEY: '',
      CORREO_SOLO_A: '',
    });
    expect(config).toMatchObject({ CORREO_MODO: 'fake', WHATSAPP_MODO: 'apagado' });
  });

  it('fuera de producción ambos canales son fake y APP_URL es el panel local', () => {
    expect(cargarConfig({ ...CONFIG_MINIMA, CORS_ORIGINS: undefined })).toMatchObject({
      CORREO_MODO: 'fake',
      WHATSAPP_MODO: 'fake',
      APP_URL: 'http://localhost:3000',
    });
  });

  it('sin APP_URL usa el primer origen de CORS_ORIGINS', () => {
    expect(
      cargarConfig({
        ...CONFIG_MINIMA,
        CORS_ORIGINS: 'https://uno.example.com,https://dos.example.com',
      }).APP_URL,
    ).toBe('https://uno.example.com');
  });

  it('APP_URL explícita manda y se le quita la "/" final', () => {
    expect(cargarConfig({ ...CONFIG_MINIMA, APP_URL: 'https://app.example.com/' }).APP_URL).toBe(
      'https://app.example.com',
    );
  });

  it.each([['no-es-url'], ['ftp://app.example.com'], ['https://app.example.com/?a=1']])(
    'rechaza APP_URL=%j',
    (valor) => {
      expect(() => cargarConfig({ ...CONFIG_MINIMA, APP_URL: valor })).toThrow(/APP_URL/);
    },
  );

  it('en producción APP_URL debe usar https', () => {
    expect(() =>
      cargarConfig({
        ...CONFIG_MINIMA,
        NODE_ENV: 'production',
        APP_URL: 'http://app.example.com',
      }),
    ).toThrow(/APP_URL/);
  });

  it('las variables vacías cuentan como no definidas', () => {
    const config = cargarConfig({
      ...CONFIG_MINIMA,
      CORREO_MODO: '',
      WHATSAPP_MODO: '',
      RESEND_API_KEY: '',
      CORREO_REMITENTE: '',
      CORREO_SOLO_A: '',
      WHATSAPP_API_VERSION: '',
      APP_URL: '',
    });
    expect(config.CORREO_MODO).toBe('fake');
    expect(config.CORREO_SOLO_A).toBeUndefined();
    expect(config.APP_URL).toBe('https://panel.example.com');
  });

  it.each([['RESEND_API_KEY'], ['CORREO_REMITENTE']])(
    'CORREO_MODO=real sin %s no arranca',
    (variable) => {
      expect(() => cargarConfig({ ...CONFIG_MINIMA, ...RESEND, [variable]: undefined })).toThrow(
        new RegExp(variable),
      );
    },
  );

  it('WHATSAPP_MODO=real sin WHATSAPP_API_VERSION no arranca', () => {
    expect(() => cargarConfig({ ...CONFIG_MINIMA, ...WHATSAPP, WHATSAPP_API_VERSION: '' })).toThrow(
      /WHATSAPP_API_VERSION/,
    );
  });

  it('con todo configurado acepta el modo real', () => {
    expect(
      cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'production', ...RESEND, ...WHATSAPP }),
    ).toMatchObject({ CORREO_MODO: 'real', WHATSAPP_MODO: 'real' });
  });

  it.each([
    ['CORREO_MODO', RESEND],
    ['WHATSAPP_MODO', WHATSAPP],
  ])('en tests nunca se acepta %s=real', (variable, variables) => {
    expect(() => cargarConfig({ ...CONFIG_MINIMA, ...variables, NODE_ENV: 'test' })).toThrow(
      new RegExp(variable),
    );
  });

  it.each([
    ['CORREO_MODO', 'apagado'],
    ['WHATSAPP_MODO', 'consola'],
    ['CORREO_REMITENTE', 'sin-arroba'],
    ['CORREO_SOLO_A', 'no-es-correo'],
    ['CORREO_SOLO_A', ' , '],
    ['WHATSAPP_API_VERSION', '23'],
  ])('rechaza %s=%j', (variable, valor) => {
    expect(() => cargarConfig({ ...CONFIG_MINIMA, [variable]: valor })).toThrow(
      new RegExp(variable),
    );
  });

  it('el error de configuración no repite las claves', () => {
    const intentar = () =>
      cargarConfig({ ...CONFIG_MINIMA, ...RESEND, CORREO_REMITENTE: undefined });
    expect(intentar).toThrow(ErrorConfiguracion);
    expect(intentar).not.toThrow(/re_clave_de_prueba/);
  });

  it('lee CORREO_SOLO_A como lista, en minúsculas y sin espacios', () => {
    expect(
      cargarConfig({ ...CONFIG_MINIMA, CORREO_SOLO_A: ' Uno@Example.com , dos@example.com,' })
        .CORREO_SOLO_A,
    ).toEqual(['uno@example.com', 'dos@example.com']);
  });
});

describe('avisos al celular (PUSH_MODO)', () => {
  const VAPID = {
    PUSH_MODO: 'real',
    VAPID_PUBLIC_KEY: 'clave-publica-de-prueba',
    VAPID_PRIVATE_KEY: 'clave-privada-de-prueba',
    VAPID_CONTACTO: 'mailto:avisos@example.com',
  };

  it('por defecto es simulado, y apagado en producción', () => {
    expect(cargarConfig(CONFIG_MINIMA).PUSH_MODO).toBe('fake');
    expect(cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'production' }).PUSH_MODO).toBe('apagado');
  });

  it.each([['VAPID_PUBLIC_KEY'], ['VAPID_PRIVATE_KEY'], ['VAPID_CONTACTO']])(
    'PUSH_MODO=real sin %s no arranca y nombra lo que falta',
    (variable) => {
      expect(() =>
        cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'production', ...VAPID, [variable]: '' }),
      ).toThrow(new RegExp(variable));
    },
  );

  it('con todo configurado acepta el modo real', () => {
    expect(cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'production', ...VAPID })).toMatchObject({
      PUSH_MODO: 'real',
    });
  });

  it('en tests nunca se acepta PUSH_MODO=real', () => {
    expect(() => cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'test', ...VAPID })).toThrow(
      /PUSH_MODO/,
    );
  });

  it.each([
    ['PUSH_MODO', 'consola'],
    ['VAPID_CONTACTO', 'avisos@example.com'],
  ])('rechaza %s=%j', (variable, valor) => {
    expect(() =>
      cargarConfig({ ...CONFIG_MINIMA, ...VAPID, NODE_ENV: 'production', [variable]: valor }),
    ).toThrow(new RegExp(variable));
  });
});

describe('cobro en línea (PAGOS_MODO)', () => {
  const MERCADO_PAGO = {
    PAGOS_MODO: 'real',
    MP_CLIENT_ID: 'id-de-prueba',
    MP_CLIENT_SECRET: 'secreto-de-prueba',
    MP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA,
    API_URL: 'https://api.example.com',
  };

  it('PAGOS_MODO es fake por defecto y apagado en producción', () => {
    expect(cargarConfig(CONFIG_MINIMA).PAGOS_MODO).toBe('fake');
    expect(cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'production' }).PAGOS_MODO).toBe('apagado');
    expect(cargarConfig({ ...CONFIG_MINIMA, PAGOS_MODO: '' }).PAGOS_MODO).toBe('fake');
  });

  it.each([['MP_CLIENT_ID'], ['MP_CLIENT_SECRET'], ['MP_CLAVE_CIFRADO']])(
    'PAGOS_MODO=real sin %s no arranca y nombra lo que falta',
    (variable) => {
      expect(() =>
        cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'production', ...MERCADO_PAGO, [variable]: '' }),
      ).toThrow(new RegExp(variable));
    },
  );

  it('con todo configurado acepta el modo real, y MP_WEBHOOK_SECRET es opcional', () => {
    const config = cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'production', ...MERCADO_PAGO });
    expect(config).toMatchObject({ PAGOS_MODO: 'real', MP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA });
    expect(config.MP_WEBHOOK_SECRET).toBeUndefined();
    expect(
      cargarConfig({
        ...CONFIG_MINIMA,
        NODE_ENV: 'production',
        ...MERCADO_PAGO,
        MP_WEBHOOK_SECRET: 'firma-de-prueba',
      }).MP_WEBHOOK_SECRET,
    ).toBe('firma-de-prueba');
  });

  it('PAGOS_MODO=real se rechaza con NODE_ENV=test', () => {
    expect(() => cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'test', ...MERCADO_PAGO })).toThrow(
      /PAGOS_MODO/,
    );
  });

  it('PAGOS_MODO=fake se rechaza en producción: nunca se simula un cobro', () => {
    expect(() =>
      cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'production', PAGOS_MODO: 'fake' }),
    ).toThrow(/PAGOS_MODO/);
    expect(
      cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'production', PAGOS_MODO: 'apagado' }).PAGOS_MODO,
    ).toBe('apagado');
  });

  it('rechaza un PAGOS_MODO desconocido', () => {
    expect(() => cargarConfig({ ...CONFIG_MINIMA, PAGOS_MODO: 'consola' })).toThrow(/PAGOS_MODO/);
  });

  it.each([
    ['no es base64', '***no-es-base64***'],
    ['mide 16 bytes', Buffer.alloc(16, 1).toString('base64')],
    ['mide 33 bytes', Buffer.alloc(33, 1).toString('base64')],
    ['es texto corto', 'corta'],
  ])('MP_CLAVE_CIFRADO debe decodificar a 32 bytes (%s)', (_caso, valor) => {
    expect(() => cargarConfig({ ...CONFIG_MINIMA, MP_CLAVE_CIFRADO: valor })).toThrow(
      /MP_CLAVE_CIFRADO/,
    );
  });

  it('acepta una MP_CLAVE_CIFRADO de 32 bytes aunque el modo no sea real', () => {
    expect(
      cargarConfig({ ...CONFIG_MINIMA, MP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA }).MP_CLAVE_CIFRADO,
    ).toBe(CLAVE_CIFRADO_PRUEBA);
  });

  it('el error de configuración no repite la clave de cifrado', () => {
    const intentar = () =>
      cargarConfig({ ...CONFIG_MINIMA, MP_CLAVE_CIFRADO: 'clave-inventada-invalida' });
    expect(intentar).toThrow(/MP_CLAVE_CIFRADO/);
    expect(intentar).not.toThrow(/clave-inventada-invalida/);
  });

  it('API_URL vale la dirección local de la API si no se define', () => {
    expect(cargarConfig(CONFIG_MINIMA).API_URL).toBe('http://localhost:4000');
    expect(cargarConfig({ ...CONFIG_MINIMA, PORT: '4100' }).API_URL).toBe('http://localhost:4100');
    expect(cargarConfig({ ...CONFIG_MINIMA, API_URL: '' }).API_URL).toBe('http://localhost:4000');
    expect(cargarConfig({ ...CONFIG_MINIMA, API_URL: 'https://api.example.com/' }).API_URL).toBe(
      'https://api.example.com',
    );
  });

  it('PAGOS_MODO=real en producción exige API_URL, y con https', () => {
    const sinApiUrl = { ...MERCADO_PAGO, API_URL: '' };
    const produccion = { ...CONFIG_MINIMA, NODE_ENV: 'production' };
    expect(() => cargarConfig({ ...produccion, ...sinApiUrl })).toThrow(/API_URL/);
    expect(() =>
      cargarConfig({ ...produccion, ...sinApiUrl, API_URL: 'http://api.example.com' }),
    ).toThrow(/API_URL/);
    expect(cargarConfig({ ...produccion, ...MERCADO_PAGO }).API_URL).toBe(
      'https://api.example.com',
    );
  });

  it('en producción una API_URL sin https se rechaza aunque el cobro no sea real', () => {
    expect(() =>
      cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'production', API_URL: 'http://api.example.com' }),
    ).toThrow(/API_URL/);
  });

  it('rechaza una API_URL que no es una dirección', () => {
    expect(() => cargarConfig({ ...CONFIG_MINIMA, API_URL: 'no-es-url' })).toThrow(/API_URL/);
  });
});

describe('CONECTAR_URL', () => {
  const configurar = (variables: Record<string, string>) =>
    cargarConfig({ ...CONFIG_MINIMA, ...variables }).CONECTAR_URL;

  it('por defecto es la página de conexión de Corexa', () => {
    expect(configurar({})).toBe('https://conectar.corexa.cl');
    expect(configurar({ CONECTAR_URL: '' })).toBe('https://conectar.corexa.cl');
  });

  it('acepta un origen, y http fuera de producción', () => {
    expect(configurar({ CONECTAR_URL: 'http://localhost:3005' })).toBe('http://localhost:3005');
  });

  it.each([
    'https://conectar.example.com/',
    'https://conectar.example.com/ruta',
    'https://conectar.example.com#x',
    'ftp://conectar.example.com',
    'conectar.example.com',
  ])('rechaza "%s"', (url) => {
    expect(() => configurar({ CONECTAR_URL: url })).toThrow('CONECTAR_URL');
  });

  it('en producción exige https', () => {
    expect(() =>
      configurar({ NODE_ENV: 'production', CONECTAR_URL: 'http://conectar.example.com' }),
    ).toThrow('CONECTAR_URL');
  });
});
