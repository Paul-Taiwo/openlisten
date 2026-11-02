'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

import { useNewMentions } from '../../hooks/feed/useNewMentions.ts';
import { plural } from '../../lib/format/plural.ts';
import type { FeedParams } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';

export function NewMentionsButton({
  projectId,
  params,
  since,
  onRefresh,
}: {
  projectId: string;
  params: FeedParams;
  since: string;
  onRefresh: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const found = useNewMentions(projectId, params, since);
  return (
    <div aria-live="polite" className="flex justify-center">
      {found === 0 ? null : (
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => {
            onRefresh();
            startTransition(() => {
              router.refresh();
            });
          }}
          className="mt-3 h-8 rounded-full max-sm:h-11"
        >
          {plural(found, 'new mention', 'new mentions')}
        </Button>
      )}
    </div>
  );
}
