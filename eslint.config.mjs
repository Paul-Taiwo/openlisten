import js from '@eslint/js';
import nextPlugin from '@next/eslint-plugin-next';
import prettier from 'eslint-config-prettier';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const RAW_NETWORK_MESSAGE =
  'Outbound requests go through an injected policy fetch from @openlisten/core (workspaceFetch or createPolicyFetch).';
const RAW_NETWORK_MODULES = [
  'node:dns',
  'dns',
  'node:dns/promises',
  'dns/promises',
  'node:net',
  'net',
  'node:tls',
  'tls',
  'node:http2',
  'http2',
  'undici',
];
const RAW_NETWORK_SUBPATHS = '^(node:)?(dns|net|tls|http2)/|^undici/';
const MODULE_LOADERS = ['node:module', 'module'];
const MODULE_LOADER_EXPORTS = ['default', 'createRequire'];
const MODULE_LOADER_ALLOWED = ['apps/web/scripts/iconsBuild.ts'];
const HTTP_MODULES = ['node:http', 'http', 'node:https', 'https'];
const HTTP_CLIENT_EXPORTS = [
  'default',
  'request',
  'get',
  'Agent',
  'globalAgent',
];

const STYLE_SYNTAX = [
  {
    selector: 'ExportDefaultDeclaration',
    message: 'Use named exports (Google TS style).',
  },
  {
    selector: 'TSModuleDeclaration[kind="namespace"]',
    message: 'Do not use namespace (Google TS style).',
  },
  {
    selector: 'PropertyDefinition > PrivateIdentifier',
    message: 'Use the private modifier, not #private (Google TS style).',
  },
];
const NETWORK_SYNTAX = [
  {
    selector:
      'ImportExpression[source.value=/^(node:)?(dns|net|tls|https?|http2|undici|module)(?![\\w-])/]',
    message: RAW_NETWORK_MESSAGE,
  },
  {
    selector: 'ImportExpression:not([source.type="Literal"])',
    message: `${RAW_NETWORK_MESSAGE} Dynamic imports take a literal module name.`,
  },
];

const networkImportPaths = [
  ...RAW_NETWORK_MODULES.map((name) => ({
    name,
    message: RAW_NETWORK_MESSAGE,
    allowTypeImports: true,
  })),
  ...HTTP_MODULES.map((name) => ({
    name,
    importNames: HTTP_CLIENT_EXPORTS,
    message: RAW_NETWORK_MESSAGE,
    allowTypeImports: true,
  })),
];
const networkImportPatterns = [
  {
    regex: RAW_NETWORK_SUBPATHS,
    message: RAW_NETWORK_MESSAGE,
    allowTypeImports: true,
  },
];

export const rawNetworkGuard = {
  files: ['**/*.{ts,tsx}'],
  ignores: [
    'packages/core/src/network/**',
    'packages/core/src/db/createDb.ts',
    'packages/core/src/queues/createRedis.ts',
    '**/__tests__/**',
  ],
  rules: {
    'no-restricted-syntax': ['error', ...STYLE_SYNTAX, ...NETWORK_SYNTAX],
    'no-restricted-globals': [
      'error',
      { name: 'fetch', message: RAW_NETWORK_MESSAGE },
    ],
    'no-restricted-properties': [
      'error',
      { object: 'globalThis', property: 'fetch', message: RAW_NETWORK_MESSAGE },
      {
        object: 'process',
        property: 'getBuiltinModule',
        message: RAW_NETWORK_MESSAGE,
      },
    ],
    '@typescript-eslint/no-require-imports': 'error',
    '@typescript-eslint/no-restricted-imports': [
      'error',
      {
        paths: [
          ...networkImportPaths,
          ...MODULE_LOADERS.map((name) => ({
            name,
            importNames: MODULE_LOADER_EXPORTS,
            message: RAW_NETWORK_MESSAGE,
            allowTypeImports: true,
          })),
        ],
        patterns: networkImportPatterns,
      },
    ],
  },
};
const moduleLoaderAllowlist = {
  files: MODULE_LOADER_ALLOWED,
  rules: {
    '@typescript-eslint/no-restricted-imports': [
      'error',
      { paths: networkImportPaths, patterns: networkImportPatterns },
    ],
  },
};

export default defineConfig(
  {
    ignores: [
      '**/node_modules/',
      '**/.next/',
      '**/next-env.d.ts',
      '**/.*/',
      'docs/',
      'apps/web/components/ui/',
      'marketing/',
    ],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        projectService: {
          allowDefaultProject: ['*.mjs', 'apps/{web,marketing}/*.mjs'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      eqeqeq: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-param-reassign': 'error',
      'prefer-arrow-callback': 'error',
      'prefer-destructuring': ['error', { object: true, array: false }],
      'prefer-object-spread': 'error',
      'no-restricted-syntax': ['error', ...STYLE_SYNTAX],
      '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
      '@typescript-eslint/explicit-member-accessibility': [
        'error',
        { accessibility: 'no-public' },
      ],
      '@typescript-eslint/naming-convention': [
        'error',
        { selector: 'default', format: ['camelCase'] },
        {
          selector: 'variable',
          format: ['camelCase', 'UPPER_CASE', 'PascalCase'],
        },
        { selector: 'function', format: ['camelCase', 'PascalCase'] },
        { selector: 'typeLike', format: ['PascalCase'] },
        { selector: 'enumMember', format: ['UPPER_CASE'] },
        { selector: 'import', format: null },
        { selector: 'objectLiteralProperty', format: null },
        { selector: 'typeProperty', format: null },
      ],
    },
  },
  {
    files: ['apps/{web,marketing}/**/*.{ts,tsx}'],
    ...react.configs.flat.recommended,
    ...react.configs.flat['jsx-runtime'],
    plugins: {
      react,
      'react-hooks': reactHooks,
      '@next/next': nextPlugin,
    },
    settings: {
      react: { version: 'detect' },
      next: { rootDir: ['apps/web', 'apps/marketing'] },
    },
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      ...react.configs.flat.recommended.rules,
      ...react.configs.flat['jsx-runtime'].rules,
      ...reactHooks.configs.recommended.rules,
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
    },
  },
  rawNetworkGuard,
  moduleLoaderAllowlist,
  {
    files: [
      'apps/{web,marketing}/app/**/{page,layout,loading,error,not-found,template,default}.tsx',
      '**/*.config.{ts,mjs}',
      'eslint.config.mjs',
    ],
    rules: {
      'no-restricted-syntax': ['error', ...NETWORK_SYNTAX],
    },
  },
  prettier,
);
