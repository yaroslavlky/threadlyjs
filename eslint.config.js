import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import tseslint from 'typescript-eslint'

export default defineConfig(
  globalIgnores([
    '**/*.threadly-host.mjs',
    '**/*.threadly-worker.mjs',
    '**/dist/**',
    '**/.astro/**',
    '**/.turbo/**',
    '.taste-skill/**',
    'coverage/**',
  ]),
  js.configs.recommended,
  {
    files: [
      'packages/**/*.ts',
      'experiments/browser/**/*.ts',
      'tests/**/*.{ts,tsx,mjs}',
      'examples/**/*.{ts,tsx}',
    ],
    rules: {
      curly: ['error', 'multi-line', 'consistent'],
      'no-else-return': 'warn',
      'no-nested-ternary': 'warn',
      'max-depth': ['warn', 4],
    },
  },
  {
    files: ['benchmarks/**/*.mjs', 'tests/runtimes/*.mjs'],
    languageOptions: {
      globals: {
        URL: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        structuredClone: 'readonly',
        performance: 'readonly',
      },
    },
  },
  {
    files: [
      'benchmarks/browser/*.mjs',
      'benchmarks/browser-run.mjs',
      'tests/runtimes/deno-permissions.mjs',
    ],
    languageOptions: {
      globals: {
        window: 'readonly',
        Worker: 'readonly',
        document: 'readonly',
        navigator: 'readonly',
        self: 'readonly',
        crossOriginIsolated: 'readonly',
      },
    },
  },
  {
    files: ['benchmarks/node.mjs', 'benchmarks/browser-run.mjs'],
    languageOptions: { globals: { process: 'readonly' } },
  },
  {
    files: ['tests/runtimes/permissions-worker.mjs'],
    languageOptions: { globals: { Deno: 'readonly', postMessage: 'readonly' } },
  },
  { files: ['**/*.{ts,tsx}'], extends: [tseslint.configs.recommended] },
)
