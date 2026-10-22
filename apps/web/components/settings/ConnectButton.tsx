'use client';

import type { OAuthProvider } from '@openlisten/core';
import { useState, useTransition } from 'react';

import {
  CONNECT_START_PROBLEMS,
  OAUTH_PROVIDER_NAMES,
} from '../../lib/constants.ts';
import { startConnectAction } from '../../lib/oauth/actions/startConnectAction.ts';
import type { StartConnectOutcome } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';

export function ConnectButton({
  projectId,
  provider,
}: {
  projectId: string;
  provider: OAuthProvider;
}) {
  const [problem, setProblem] = useState<Exclude<
    StartConnectOutcome['status'],
    'started'
  > | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <>
      <Button
        type="button"
        disabled={pending}
        onClick={() => {
          setProblem(null);
          startTransition(async () => {
            const outcome = await startConnectAction(projectId, provider).catch(
              (): StartConnectOutcome => ({ status: 'failed' }),
            );
            if (outcome.status === 'started') {
              window.location.assign(outcome.url);
              return;
            }
            setProblem(outcome.status);
          });
        }}
        className="h-8 max-sm:h-11"
      >
        {pending ? 'Connecting…' : `Connect ${OAUTH_PROVIDER_NAMES[provider]}`}
      </Button>
      {problem === null ? null : (
        <p role="alert" className="basis-full text-xs text-danger">
          {CONNECT_START_PROBLEMS[problem]}
        </p>
      )}
    </>
  );
}
