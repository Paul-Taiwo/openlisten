import { describe, expect, it } from 'vitest';

import { outputConfigSchema } from '../src/schemas.ts';

describe('outputConfigSchema', () => {
  it('rejects a blank or malformed address instead of throwing', () => {
    for (const output of [
      { kind: 'slack', webhookUrl: '' },
      { kind: 'discord', webhookUrl: 'not a url' },
      { kind: 'webhook', url: '', secret: 's'.repeat(32) },
    ])
      expect(outputConfigSchema.safeParse(output).success).toBe(false);
  });

  it('still rejects credentials in the address', () => {
    expect(
      outputConfigSchema.safeParse({
        kind: 'slack',
        webhookUrl: 'https://user:pass@hooks.slack.com/services/x',
      }).success,
    ).toBe(false);
  });
});
