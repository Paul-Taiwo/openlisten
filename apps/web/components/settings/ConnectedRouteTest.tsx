'use client';

import { useState } from 'react';

import {
  CONNECTED_TEST_HINT,
  ROUTE_TEST_RESULTS,
  SAVED_TEAM_CHECK_HINT,
  SAVED_TEAM_CHECK_RESULTS,
} from '../../lib/constants.ts';
import { testSavedRouteAction } from '../../lib/routes/actions/testSavedRouteAction.ts';
import type {
  ConnectedRouteTestProps,
  RouteTestOutcome,
} from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';

export function ConnectedRouteTest({
  projectId,
  routeId,
  provider,
  disabled,
}: ConnectedRouteTestProps) {
  const linear = provider === 'linear';
  const [result, setResult] = useState<RouteTestOutcome | 'pending' | null>(
    null,
  );
  return (
    <div className="mt-[18px] flex flex-wrap items-center gap-3">
      <Button
        type="button"
        variant="outline"
        disabled={disabled || result === 'pending'}
        onClick={() => {
          setResult('pending');
          void testSavedRouteAction(projectId, routeId)
            .catch(() => 'failed' as const)
            .then(setResult);
        }}
        className="h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
      >
        {linear ? 'Check team' : 'Send test message'}
      </Button>
      <span
        aria-live="polite"
        className={
          result === 'ok'
            ? 'text-xs text-brand'
            : 'text-xs text-muted-foreground'
        }
      >
        {result === null
          ? linear
            ? SAVED_TEAM_CHECK_HINT
            : CONNECTED_TEST_HINT
          : linear
            ? SAVED_TEAM_CHECK_RESULTS[result]
            : ROUTE_TEST_RESULTS[result]}
      </span>
    </div>
  );
}
