import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadBootstrapConfig } from '../src/index.ts';

const EXAMPLE_PATH = resolve(import.meta.dirname, '../../../.env.example');
const SETTING = /^([A-Z0-9_]+)=(.*)$/;
const INLINE_COMMENT = /\s+#.*$/;

function readAsCompose(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const match = SETTING.exec(line);
    if (match === null) continue;
    const [, key = '', raw = ''] = match;
    env[key] = raw.trimStart().startsWith('#')
      ? raw.trim()
      : raw.replace(INLINE_COMMENT, '').trim();
  }
  return env;
}

describe('.env.example', () => {
  it('starts the app when Docker Compose reads it as an env file', () => {
    const env = readAsCompose(readFileSync(EXAMPLE_PATH, 'utf8'));
    expect(() => loadBootstrapConfig(env)).not.toThrow();
  });
});
