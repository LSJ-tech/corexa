import { configNode } from '@corexa/config-eslint/node';
import { defineConfig } from 'eslint/config';

export default defineConfig(
  { ignores: ['publico/js/escena/**', '.cloudflare/**', 'cloudflare.config.ts'] },
  configNode({ tsconfigRootDir: import.meta.dirname }),
  {
    files: ['publico/js/**'],
    languageOptions: {
      globals: { document: 'readonly', window: 'readonly', IntersectionObserver: 'readonly' },
    },
  },
);
