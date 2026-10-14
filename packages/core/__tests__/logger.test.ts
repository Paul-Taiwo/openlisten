import { describe, expect, it } from 'vitest';

import { createLogger } from '../src/logger/createLogger.ts';

function capture() {
  const lines: string[] = [];
  const logger = createLogger({
    name: 'test',
    destination: { write: (line: string) => lines.push(line) },
  });
  return { logger, output: () => lines.join('') };
}

describe('createLogger redaction', () => {
  it('redacts secrets nested at any depth and inside arrays', () => {
    const { logger, output } = capture();
    logger.info(
      {
        context: { credentials: { password: 'fake-deep-secret' } },
        users: [{ clientSecret: 'fake-array-secret' }],
      },
      'test',
    );
    expect(output()).not.toContain('fake-deep-secret');
    expect(output()).not.toContain('fake-array-secret');
  });

  it('redacts env credential names, OAuth tokens and any-case headers', () => {
    const { logger, output } = capture();
    logger.info(
      {
        config: {
          X_BEARER_TOKEN: 'fake-env-secret',
          REDDIT_PASSWORD: 'fake-reddit-secret',
          DATABASE_URL: 'postgres://u:fake-db-secret@h/db',
          GITHUB_TOKEN: 'fake-github-secret',
          OPENAI_API_KEY: 'fake-api-secret',
        },
        response: { access_token: 'fake-oauth-secret', refreshJwt: 'fake-jwt' },
        init: { headers: { Authorization: 'Bearer fake-header-secret' } },
      },
      'test',
    );
    for (const secret of [
      'fake-env-secret',
      'fake-reddit-secret',
      'fake-db-secret',
      'fake-github-secret',
      'fake-api-secret',
      'fake-oauth-secret',
      'fake-jwt',
      'fake-header-secret',
    ]) {
      expect(output()).not.toContain(secret);
    }
  });

  it('redacts the encryption key and output webhook URLs', () => {
    const { logger, output } = capture();
    logger.info(
      {
        config: { ENCRYPTION_KEY: 'fake-encryption-secret' },
        output: {
          webhookUrl: 'https://hooks.slack.com/services/fake-hook-secret',
        },
      },
      'test',
    );
    expect(output()).not.toContain('fake-encryption-secret');
    expect(output()).not.toContain('fake-hook-secret');
  });

  it('redacts child bindings', () => {
    const { logger, output } = capture();
    logger.child({ session: 'fake-binding-secret', source: 'x' }).info('test');
    expect(output()).not.toContain('fake-binding-secret');
    expect(output()).toContain('"source":"x"');
  });

  it('keeps errors diagnosable while redacting their secret properties', () => {
    const { logger, output } = capture();
    const error = Object.assign(
      new Error('request failed', {
        cause: new Error('socket closed'),
      }),
      { token: 'fake-error-secret', status: 503 },
    );
    logger.error({ err: error }, 'test');
    const entry = JSON.parse(output()) as {
      err: {
        message: string;
        stack: string;
        status: number;
        cause: { message: string };
      };
    };
    expect(output()).not.toContain('fake-error-secret');
    expect(entry.err.message).toContain('request failed');
    expect(entry.err.stack).toContain('request failed');
    expect(entry.err.status).toBe(503);
    expect(output()).toContain('socket closed');
  });

  it('leaves ordinary fields alone', () => {
    const { logger, output } = capture();
    logger.info(
      { sourceId: 's1', keywords: ['moniepoint'], jobId: 'j' },
      'test',
    );
    expect(output()).toContain('"sourceId":"s1"');
    expect(output()).toContain('"keywords":["moniepoint"]');
    expect(output()).toContain('"jobId":"j"');
  });
});
