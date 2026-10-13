import { describe, expect, it } from 'vitest';

describe('package entry', () => {
  it('loads', async () => {
    await expect(import('../src/index.js')).resolves.toBeDefined();
  });
});
