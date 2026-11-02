import { describe, expect, it } from 'vitest';

import { spikeAlertSchema } from '../src/index.ts';
import { spikeAlert } from './helpers.ts';

describe('stored spike boundary', () => {
  it('restores dates and nullable fields from a stored JSON event', () => {
    const input = spikeAlert();
    const json: unknown = JSON.parse(JSON.stringify(input));
    expect(spikeAlertSchema.parse(json)).toEqual(input);
  });
  it('accepts null surge and nullable post metadata', () => {
    const input = spikeAlert();
    input.surge = null;
    input.topPosts = input.topPosts.map((post) => ({
      ...post,
      summary: null,
      author: null,
      label: null,
      relevance: null,
    }));
    expect(spikeAlertSchema.parse(JSON.parse(JSON.stringify(input)))).toEqual(
      input,
    );
  });
  it.each([-1, 1.5])('rejects invalid author count %s', (authors) => {
    expect(
      spikeAlertSchema.safeParse({ ...spikeAlert(), authors }).success,
    ).toBe(false);
  });
  it('requires the author count and per-post summary field', () => {
    expect(
      spikeAlertSchema.safeParse({ ...spikeAlert(), authors: undefined })
        .success,
    ).toBe(false);
    const input = spikeAlert();
    const missingSummary = {
      ...input,
      topPosts: input.topPosts.map((post) => ({ ...post, summary: undefined })),
    };
    expect(spikeAlertSchema.safeParse(missingSummary).success).toBe(false);
  });
  it('rejects invalid dates and unsafe source URL schemes', () => {
    const input = spikeAlert();
    expect(
      spikeAlertSchema.safeParse({ ...input, detectedAt: 'not-a-date' })
        .success,
    ).toBe(false);
    expect(
      spikeAlertSchema.safeParse({
        ...input,
        topPosts: input.topPosts.map((post) => ({
          ...post,
          url: 'javascript:alert(1)',
        })),
      }).success,
    ).toBe(false);
  });
});
