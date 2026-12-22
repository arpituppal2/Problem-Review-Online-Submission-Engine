// ESLint 10 flat config. Runs eslint:recommended over server + client.
// New code must be lint-clean; the DX10 baseline commit made legacy clean.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import unusedImports from 'eslint-plugin-unused-imports';

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['server/**/*.js'],
    languageOptions: { globals: { ...globals.node } },
    plugins: { 'unused-imports': unusedImports },
    rules: { 'unused-imports/no-unused-imports': 'error' },
  },
  {
    // Root-level tooling files (eslint config, commitlint, setup scripts)
    files: [
      'eslint.config.mjs',
      'commitlint.config.js',
      'scripts/**/*.mjs',
      'scripts/**/*.js',
    ],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser, module: 'readonly', require: 'readonly' },
    },
    rules: { 'no-console': 'off' },
  },
  {
    // Client build tooling and node-side scripts (vite config, capture/audit scripts)
    files: ['client/vite.config.js', 'client/scripts/**/*.mjs', 'client/scripts/**/*.js'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser, module: 'readonly', require: 'readonly' },
    },
    rules: { 'no-console': 'off' },
  },
  {
    // Server CLI scripts legitimately log to stdout
    files: ['server/src/scripts/**/*.js', 'server/src/test-setup.js', 'server/src/index.js'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['client/src/__tests__/**/*.{js,jsx}', 'client/src/test-setup.{js,jsx}'],
    languageOptions: {
      // Test files run under Node's process and jsdom's window at the same time.
      globals: { ...globals.browser, ...globals.node },
    },
  },
  {
    files: ['client/**/*.js', 'client/**/*.jsx'],
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true }, ecmaVersion: 'latest', sourceType: 'module' },
    },
    plugins: { 'react-hooks': reactHooks, 'unused-imports': unusedImports },
    rules: {
      // Classic hooks rules only — the v6 recommended set (set-state-in-effect,
      // purity, immutability, ...) targets React Compiler and is too strict for
      // the legacy surface. New components should still follow these.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'unused-imports/no-unused-imports': 'error',
    },
  },
  {
    rules: {
      // Catch params and catch-callback params named error/err/e are idiomatic
      // here. caughtErrors: 'none' exempts catch (error) clauses; the arg
      // pattern exempts .catch((error) => ...) callbacks.
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^(error|err|e|_)$', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
];
