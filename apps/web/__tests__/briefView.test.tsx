// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { BriefView } from '../components/briefs/BriefView.tsx';

afterEach(cleanup);

function entry(pileOns: number) {
  return {
    date: '2026-10-14',
    brief: {
      project: { id: '9f3c1d4e-0000-4000-8000-000000000001', name: 'Zuripay' },
      date: '2026-10-14',
      periodStart: new Date('2026-10-13T08:00:00Z'),
      periodEnd: new Date('2026-10-14T08:00:00Z'),
      mentionsSeen: 0,
      relevantCount: 0,
      overview: null,
      groups: [],
      actions: [],
      quiet: true,
      pileOns: Array.from({ length: pileOns }, () => ({
        detectedAt: new Date('2026-10-14T05:00:00Z'),
        windowMinutes: 60,
        mentions: 12,
        authors: 9,
        founderTags: 0,
      })),
      overflow: [],
      feedUrl: null,
    },
  };
}

describe('BriefView with no relevant mentions', () => {
  it.each([
    { name: 'a pile-on', pileOns: 1, quietClaim: false },
    { name: 'nothing', pileOns: 0, quietClaim: true },
  ])(
    'calls the day quiet only when it had $name',
    ({ pileOns, quietClaim }) => {
      render(
        <BriefView entry={entry(pileOns)} schedule={null} permalink={null} />,
      );
      expect(screen.queryAllByText(/quiet day/iu).length > 0).toBe(quietClaim);
      expect(screen.getByRole('link', { name: 'View mentions' })).toBeTruthy();
    },
  );
});
