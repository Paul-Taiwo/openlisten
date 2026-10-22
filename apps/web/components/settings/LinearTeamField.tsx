'use client';

import type { StagedConnectView } from '@openlisten/core';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { LINEAR_TEAM_PROBLEMS, SELECT_CLASS } from '../../lib/constants.ts';
import { loadLinearTeamsAction } from '../../lib/oauth/actions/loadLinearTeamsAction.ts';
import type { LinearTeamsOutcome } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { Label } from '../ui/label.tsx';

export function LinearTeamField({
  projectId,
  intentId,
  teams,
  teamId,
  onTeam,
  disabled,
}: {
  projectId: string;
  intentId: string;
  teams: StagedConnectView['linearTeams'];
  teamId: string | null;
  onTeam: (teamId: string | null) => void;
  disabled: boolean;
}) {
  const router = useRouter();
  const [problem, setProblem] = useState<
    keyof typeof LINEAR_TEAM_PROBLEMS | null
  >(null);
  const [pending, startTransition] = useTransition();
  const ready = teams?.fresh === true;
  const load = (more: boolean) => {
    startTransition(async () => {
      const outcome = await loadLinearTeamsAction(
        projectId,
        intentId,
        more,
      ).catch((): LinearTeamsOutcome => 'failed');
      if (outcome === 'ok' || outcome === 'complete') {
        setProblem(null);
        if (!more) onTeam(null);
        router.refresh();
        return;
      }
      setProblem(outcome);
    });
  };
  const help =
    teams === null
      ? 'Load your Linear teams, then choose where new issues go.'
      : !ready
        ? 'This team list is out of date. Load teams again.'
        : teams.teams.length === 0
          ? 'This Linear account can’t see any teams. Cancel, then connect an account that belongs to a team.'
          : 'Only teams this Linear account can access are listed.';
  return (
    <div className="mt-[18px] grid grid-cols-[minmax(0,1fr)] content-start gap-[7px]">
      <Label htmlFor="connect-team" className="leading-normal font-medium">
        Team
      </Label>
      {ready && teams.teams.length > 0 ? (
        <select
          id="connect-team"
          disabled={disabled || pending}
          value={teamId ?? ''}
          onChange={(event) => {
            onTeam(event.target.value === '' ? null : event.target.value);
          }}
          className={SELECT_CLASS}
        >
          <option value="" disabled>
            Choose a team
          </option>
          {teams.teams.map((team) => (
            <option key={team.id} value={team.id}>
              {team.name}
            </option>
          ))}
        </select>
      ) : null}
      <p className="field-help">{help}</p>
      {ready && !teams.more ? null : (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={disabled || pending}
            onClick={() => {
              load(ready);
            }}
            className="h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
          >
            {pending
              ? 'Loading teams…'
              : ready
                ? 'Load more teams'
                : teams === null
                  ? 'Load teams'
                  : 'Load teams again'}
          </Button>
        </div>
      )}
      {problem === null ? null : (
        <p role="alert" className="text-xs text-danger">
          {LINEAR_TEAM_PROBLEMS[problem]}
        </p>
      )}
    </div>
  );
}
