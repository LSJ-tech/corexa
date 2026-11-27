import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Zona horaria lejana a Chile (UTC+14) para probar que las fechas no dependen del servidor.
    env: { TZ: 'Pacific/Kiritimati' },
  },
});
