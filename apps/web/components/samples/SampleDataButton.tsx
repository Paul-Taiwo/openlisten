'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

import { SAMPLE_COPY } from '../../lib/constants.ts';
import { loadSampleDataAction } from '../../lib/samples/actions/loadSampleDataAction.ts';
import type { SampleDataButtonProps, SampleOutcome } from '../../lib/types.ts';
import { useToast } from '../toast/useToast.ts';
import { Button } from '../ui/button.tsx';

export function SampleDataButton({ workspaceId }: SampleDataButtonProps) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant="outline"
      disabled={pending}
      className="mt-5 h-9 max-sm:h-11"
      onClick={() => {
        startTransition(async () => {
          const result = await loadSampleDataAction(workspaceId).catch(
            (): SampleOutcome => ({ status: 'failed' }),
          );
          if (result.status !== 'ok') {
            toast(SAMPLE_COPY.failed, 'error');
            return;
          }
          router.push(`/?project=${result.projectId}`);
          router.refresh();
        });
      }}
    >
      {pending ? SAMPLE_COPY.pending : SAMPLE_COPY.load}
    </Button>
  );
}
