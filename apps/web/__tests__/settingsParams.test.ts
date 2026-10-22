import { describe, expect, it } from 'vitest';

import { settingsParamsSchema } from '../lib/schemas.ts';

describe('settingsParamsSchema cleanupBefore', () => {
  it('accepts a cursor with a real uuid', () => {
    expect(
      settingsParamsSchema.parse({
        cleanupBefore: '1792515820987_06e95021-9871-4b57-9cce-5714a80b8600',
      }).cleanupBefore,
    ).toEqual({
      createdAt: new Date(1792515820987),
      id: '06e95021-9871-4b57-9cce-5714a80b8600',
    });
  });

  it('drops a malformed cursor instead of passing it on', () => {
    for (const cleanupBefore of [
      `1_${'-'.repeat(36)}`,
      '1_not-a-uuid',
      'x_06e95021-9871-4b57-9cce-5714a80b8600',
    ])
      expect(
        settingsParamsSchema.parse({ cleanupBefore }).cleanupBefore,
      ).toBeUndefined();
  });
});
