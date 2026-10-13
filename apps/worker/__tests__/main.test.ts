import { describe, expect, it } from 'vitest';

describe('worker entry', () => {
  it('loads', async () => {
    await expect(import('../src/main.js')).resolves.toBeDefined();
  });
});
