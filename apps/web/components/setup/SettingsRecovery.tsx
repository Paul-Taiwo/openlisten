'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { resetSettingsAction } from '../../lib/connections/resetSettingsAction.ts';
import { RESET_PROBLEMS } from '../../lib/constants.ts';
import type { ResetSettingsOutcome } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { SetupField } from './SetupField.tsx';

export function SettingsRecovery({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [failed, setFailed] = useState<Exclude<
    ResetSettingsOutcome,
    'ok'
  > | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div role="alert" className="mb-5 rounded-md bg-fill p-4">
      <b className="font-medium">Saved keys can’t be read</b>
      <p className="mt-1 text-muted-foreground">
        They were saved with a different ENCRYPTION_KEY, or the saved data is
        damaged. Polling, classification and alerts are paused. Clearing removes
        this workspace’s saved keys and its defaults, so projects follow the
        instance defaults until you set them again. Projects, routes and
        instance settings stay as they are.
      </p>
      <div className="mt-3 grid gap-2 sm:max-w-sm">
        <SetupField
          id="recovery-password"
          label="Your password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
        {failed === null ? null : (
          <p className="text-xs text-danger">{RESET_PROBLEMS[failed]}</p>
        )}
        <Button
          type="button"
          disabled={pending || password === ''}
          onClick={() => {
            startTransition(async () => {
              const outcome = await resetSettingsAction(
                projectId,
                password,
              ).catch(() => 'password' as const);
              if (outcome !== 'ok') {
                setFailed(outcome);
                if (outcome !== 'password') router.refresh();
                return;
              }
              router.refresh();
            });
          }}
          className="h-8 w-fit max-sm:h-11"
        >
          Clear keys and defaults
        </Button>
      </div>
    </div>
  );
}
