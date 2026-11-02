'use client';

import { useEffect, useState } from 'react';

import { NEW_MENTIONS_POLL_MS } from '../../lib/constants.ts';
import { countNewMentionsAction } from '../../lib/feed/actions/countNewMentionsAction.ts';
import type { FeedParams } from '../../lib/types.ts';

export function useNewMentions(
  projectId: string,
  params: FeedParams,
  since: string,
): number {
  const [found, setFound] = useState({ since, total: 0 });

  useEffect(() => {
    let live = true;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void countNewMentionsAction(projectId, params, since).then(
        (total) => {
          if (live) setFound({ since, total });
        },
        () => undefined,
      );
    }, NEW_MENTIONS_POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [projectId, params, since]);

  return found.since === since ? found.total : 0;
}
