import { describe, expect, it } from 'vitest';

describe('home page', () => {
  it('loads', async () => {
    await expect(import('../app/page.tsx')).resolves.toBeDefined();
  });
});
