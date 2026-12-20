import tseslint from 'typescript-eslint';

// Blocking rules focus on definite programming mistakes. Legacy style and
// unused variables do not cause unrelated production changes in this P1 lot.
const correctness = {
  'no-debugger': 'error',
  'no-dupe-keys': 'error',
  'no-unreachable': 'error',
  'no-constant-binary-expression': 'error',
  'no-fallthrough': 'error',
  'no-self-assign': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-negation': 'error',
};
export default [
  { ignores: ['build/**', 'node_modules/**', 'coverage/**'] },
  {
    files: ['src/**/*.ts', 'db-config.ts'],
    languageOptions: { parser: tseslint.parser, sourceType: 'module' },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      ...correctness,
      '@typescript-eslint/no-duplicate-enum-values': 'error',
      '@typescript-eslint/no-non-null-asserted-optional-chain': 'error',
      '@typescript-eslint/no-unsafe-declaration-merging': 'error',
      '@typescript-eslint/no-misused-new': 'error',
    },
  },
  {
    files: ['test/**/*.cjs', 'scripts/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', ecmaVersion: 'latest' },
    rules: correctness,
  },
];
