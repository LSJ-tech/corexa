import js from '@eslint/js';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

/**
 * Reglas comunes a todo el monorepo: TypeScript estricto con chequeo de tipos.
 * @param {{ tsconfigRootDir: string }} opciones
 */
export function configBase({ tsconfigRootDir }) {
  return defineConfig(
    { ignores: ['dist/**', '.next/**', '.turbo/**', '.expo/**', 'coverage/**', 'next-env.d.ts'] },
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    {
      languageOptions: {
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      rules: {
        eqeqeq: ['error', 'always'],
        '@typescript-eslint/consistent-type-imports': 'error',
        '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      },
    },
    {
      // Archivos de configuración en JavaScript: sin chequeo de tipos.
      files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
      extends: [tseslint.configs.disableTypeChecked],
    },
    prettier,
  );
}
