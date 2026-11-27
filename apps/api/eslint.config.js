import { configNode } from '@corexa/config-eslint/node';
import { defineConfig } from 'eslint/config';

export default defineConfig(
  { ignores: ['src/generated/**'] },
  configNode({ tsconfigRootDir: import.meta.dirname }),
  {
    // El cliente de Prisma solo se usa a través de src/lib/db, que fija el contexto
    // de gimnasio para RLS. Importarlo directo en otro lado permitiría saltarse ese paso.
    files: ['src/**/*.ts'],
    ignores: ['src/lib/db/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/generated/prisma/*', '**/generated/prisma'],
              message: 'Usa src/lib/db (enContexto) en vez del cliente de Prisma directo.',
            },
          ],
        },
      ],
    },
  },
);
