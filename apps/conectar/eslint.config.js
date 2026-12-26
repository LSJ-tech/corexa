import { configNode } from '@corexa/config-eslint/node';
import { defineConfig } from 'eslint/config';

export default defineConfig(
  { ignores: ['publico/js/**', '.cloudflare/**', 'cloudflare.config.ts'] },
  configNode({ tsconfigRootDir: import.meta.dirname }),
);
