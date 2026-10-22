'use client';

import { useState } from 'react';

import {
  SAVED_TEAM_CHECK_HINT,
  SAVED_TEAM_CHECK_RESULTS,
} from '../../lib/constants.ts';
import { testSavedRouteAction } from '../../lib/routes/actions/testSavedRouteAction.ts';
import type {
  LinearTeamCheckProps,
  RouteTestOutcome,
} from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';

export function LinearTeamCheck({
  projectId,
  routeId,
  password,
  disabled,
}: LinearTeamCheckProps) {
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
          void testSavedRouteAction(
            projectId,
            routeId,
            password === '' ? null : password,
          )
            .catch(() => 'failed' as const)
            .then(setResult);
        }}
        className="h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
      >
        Check team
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
          ? SAVED_TEAM_CHECK_HINT
          : SAVED_TEAM_CHECK_RESULTS[result]}
      </span>
    </div>
  );
}
