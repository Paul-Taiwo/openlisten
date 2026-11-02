// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SpikeBanner } from '../components/feed/SpikeBanner.tsx';

afterEach(cleanup);

describe('SpikeBanner', () => {
  it('opens and closes the details panel it controls', () => {
    render(
      <SpikeBanner
        spike={{
          id: 'spike',
          detectedAt: '2026-10-14T12:00:00.000Z',
          windowMinutes: 60,
          mentions: 12,
          authors: 9,
          founderTags: 0,
          labelCounts: [],
          topPosts: [
            {
              url: 'https://example.com/1',
              sourceType: 'x',
              author: 'person1',
              text: 'charged twice',
            },
          ],
        }}
      />,
    );
    const toggle = screen.getByRole('button', { expanded: false });
    const panel = document.getElementById(
      toggle.getAttribute('aria-controls') ?? '',
    );
    expect(panel?.hidden).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel?.hidden).toBe(false);
    expect(screen.getByRole('link').getAttribute('href')).toBe(
      'https://example.com/1',
    );
    fireEvent.click(toggle);
    expect(panel?.hidden).toBe(true);
  });
});
