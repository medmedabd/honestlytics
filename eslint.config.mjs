import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'packages/sdk/demo/**', 'bench/**', '*.mjs', '*.mts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        project: ['./api/tsconfig.json', './consumer/tsconfig.json', './packages/*/tsconfig.json', './tests/tsconfig.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // A forgotten await is how a pipeline loses data quietly.
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
);
