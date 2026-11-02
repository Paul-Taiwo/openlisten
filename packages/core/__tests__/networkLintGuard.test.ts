import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const ADAPTER = 'packages/sources/src/x/createXAdapter.ts';
const SEAM = 'packages/core/src/network/createPolicyFetch.ts';
const GUARD_RULES = new Set([
  'no-restricted-globals',
  'no-restricted-properties',
  '@typescript-eslint/no-restricted-imports',
  '@typescript-eslint/no-require-imports',
  'no-restricted-syntax',
]);
const PAGE = 'apps/web/app/page.tsx';
const LINT_TIMEOUT_MS = 60_000;

const eslint = new ESLint({ cwd: ROOT });

async function guardHits(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).flatMap((message) =>
    message.ruleId !== null && GUARD_RULES.has(message.ruleId)
      ? [message.ruleId]
      : [],
  );
}

describe('raw network lint guard', () => {
  it.each([
    [
      'raw global fetch',
      "export const sample = () => fetch('https://example.com');\n",
      'no-restricted-globals',
    ],
    [
      'globalThis.fetch',
      "export const sample = () => globalThis.fetch('https://example.com');\n",
      'no-restricted-properties',
    ],
    [
      "an import of 'node:net'",
      "import { connect } from 'node:net';\n\nexport const sample = connect;\n",
      '@typescript-eslint/no-restricted-imports',
    ],
    [
      "require('dns')",
      "export const sample: unknown = require('dns');\n",
      '@typescript-eslint/no-require-imports',
    ],
    [
      "a dynamic import of 'node:http'",
      "export const sample = () => import('node:http');\n",
      'no-restricted-syntax',
    ],
    [
      "a dynamic import of 'https'",
      "export const sample = () => import('https');\n",
      'no-restricted-syntax',
    ],
    [
      "a dynamic import of 'undici'",
      "export const sample = () => import('undici');\n",
      'no-restricted-syntax',
    ],
    [
      "a dynamic import of 'dns/promises'",
      "export const sample = () => import('dns/promises');\n",
      'no-restricted-syntax',
    ],
    [
      "a dynamic import of 'node:tls'",
      "export const sample = () => import('node:tls');\n",
      'no-restricted-syntax',
    ],
    [
      "an import of 'node:http2'",
      "import { connect } from 'node:http2';\n\nexport const sample = connect;\n",
      '@typescript-eslint/no-restricted-imports',
    ],
    [
      "a renamed import of 'http2'",
      "import { connect as open } from 'http2';\n\nexport const sample = open;\n",
      '@typescript-eslint/no-restricted-imports',
    ],
    [
      "a namespace import of 'node:http2'",
      "import * as h2 from 'node:http2';\n\nexport const sample = h2;\n",
      '@typescript-eslint/no-restricted-imports',
    ],
    [
      "a dynamic import of 'node:http2'",
      "export const sample = () => import('node:http2');\n",
      'no-restricted-syntax',
    ],
    [
      'an import of an undici subpath',
      "import { Agent } from 'undici/lib/agent';\n\nexport const sample = Agent;\n",
      '@typescript-eslint/no-restricted-imports',
    ],
    [
      "createRequire from 'node:module'",
      "import { createRequire } from 'node:module';\n\nexport const sample = createRequire;\n",
      '@typescript-eslint/no-restricted-imports',
    ],
    [
      "a renamed createRequire from 'module'",
      "import { createRequire as load } from 'module';\n\nexport const sample = load;\n",
      '@typescript-eslint/no-restricted-imports',
    ],
    [
      "a namespace import of 'node:module'",
      "import * as loader from 'node:module';\n\nexport const sample = loader;\n",
      '@typescript-eslint/no-restricted-imports',
    ],
    [
      "a default import of 'module'",
      "import loader from 'module';\n\nexport const sample = loader;\n",
      '@typescript-eslint/no-restricted-imports',
    ],
    [
      "a dynamic import of 'node:module'",
      "export const sample = () => import('node:module');\n",
      'no-restricted-syntax',
    ],
    [
      'process.getBuiltinModule',
      "export const sample = () => process.getBuiltinModule('node:net');\n",
      'no-restricted-properties',
    ],
    [
      'a dynamic import of a computed name',
      "const name = 'node:net';\n\nexport const sample = () => import(name);\n",
      'no-restricted-syntax',
    ],
  ])(
    'rejects %s outside the network seam',
    async (name, code, rule) => {
      expect(await guardHits(code, ADAPTER)).toContain(rule);
    },
    LINT_TIMEOUT_MS,
  );

  it(
    'rejects a dynamic network import in a Next.js page',
    async () => {
      expect(
        await guardHits(
          "export default async function Page() {\n  await import('undici');\n  return null;\n}\n",
          PAGE,
        ),
      ).toContain('no-restricted-syntax');
    },
    LINT_TIMEOUT_MS,
  );

  it(
    'allows dynamic imports of other modules',
    async () => {
      expect(
        await guardHits(
          "export const sample = () => import('@openlisten/core/config');\n",
          ADAPTER,
        ),
      ).toEqual([]);
      expect(
        await guardHits(
          "export const sample = () => import('netmask');\n",
          ADAPTER,
        ),
      ).toEqual([]);
    },
    LINT_TIMEOUT_MS,
  );

  it(
    'allows createRequire only in the icon build script',
    async () => {
      expect(
        await guardHits(
          "import { createRequire } from 'node:module';\n\nexport const sample = createRequire;\n",
          'apps/web/scripts/iconsBuild.ts',
        ),
      ).toEqual([]);
      expect(
        await guardHits(
          "import { connect } from 'node:http2';\n\nexport const sample = connect;\n",
          'apps/web/scripts/iconsBuild.ts',
        ),
      ).toContain('@typescript-eslint/no-restricted-imports');
    },
    LINT_TIMEOUT_MS,
  );

  it(
    'allows an injected fetch parameter and the seam itself',
    async () => {
      expect(
        await guardHits(
          "export const sample = (fetch: typeof globalThis.fetch) =>\n  fetch('https://example.com');\n",
          ADAPTER,
        ),
      ).toEqual([]);
      expect(
        await guardHits(
          "import { isIP } from 'node:net';\n\nexport const sample = isIP;\n",
          SEAM,
        ),
      ).toEqual([]);
    },
    LINT_TIMEOUT_MS,
  );
});
