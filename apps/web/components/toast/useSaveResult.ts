'use client';

import { useRouter } from 'next/navigation';

import { SAVED_TOAST } from '../../lib/constants.ts';
import { useToast } from './useToast.ts';

export function useSaveResult<Outcome extends string>(
  problems: Record<Exclude<Outcome, 'ok'>, string>,
): (result: Outcome) => void {
  const toast = useToast();
  const router = useRouter();
  return (result) => {
    if (result === 'ok') {
      toast(SAVED_TOAST, 'success');
      return;
    }
    if (result === 'password') return;
    const message = problems[result as Exclude<Outcome, 'ok'>];
    toast(
      message,
      'error',
      result === 'conflict'
        ? {
            action: {
              label: 'Reload',
              onClick: () => {
                router.refresh();
              },
            },
          }
        : {},
    );
  };
}
