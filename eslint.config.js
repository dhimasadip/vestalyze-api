import js from '@eslint/js';
import ts from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default ts.config(
  {
    ignores: [
      'dist/',
      'node_modules/',
      'coverage/',
      'src/db/migrations/',
      'pnpm-lock.yaml',
      '.tsbuildinfo',
      // k6 scripts run in the k6 JS runtime — `__ENV`, `__VU`, etc. are k6
      // globals not Node ones, and the import URLs (`k6/http`) aren't on
      // disk. Lint them via k6's own linter, not eslint.
      'scripts/k6/',
    ],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  prettier,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
);
