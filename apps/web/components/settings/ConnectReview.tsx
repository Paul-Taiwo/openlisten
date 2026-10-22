'use client';

import type { StagedConnectView } from '@openlisten/core';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  CONNECT_PROVIDER_NAMES,
  CONNECT_SAVE_PROBLEMS,
  EMPTY_ROUTE,
} from '../../lib/constants.ts';
import { activateConnectAction } from '../../lib/oauth/actions/activateConnectAction.ts';
import { cancelConnectAction } from '../../lib/oauth/actions/cancelConnectAction.ts';
import { routeMatch } from '../../lib/routes/routeMatch.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type {
  ConnectSaveOutcome,
  LabelOption,
  RouteDraft,
} from '../../lib/types.ts';
import { RouteFilters } from '../setup/RouteFilters.tsx';
import { SetupCard } from '../setup/SetupCard.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { LinearTeamField } from './LinearTeamField.tsx';
import { Button } from '../ui/button.tsx';

export function ConnectReview({
  projectId,
  projectName,
  view,
  labels,
}: {
  projectId: string;
  projectName: string;
  view: StagedConnectView;
  labels: LabelOption[];
}) {
  const router = useRouter();
  const provider = CONNECT_PROVIDER_NAMES[view.provider];
  const linear = view.provider === 'linear';
  const [route, setRoute] = useState<RouteDraft>({
    ...EMPTY_ROUTE,
    kind: view.provider,
    name: linear ? `${provider} issues` : view.target,
    briefs: !linear,
  });
  const [teamId, setTeamId] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<
    | Exclude<ConnectSaveOutcome, 'ok'>
    | 'team'
    | 'cancel'
    | 'cancel-missing'
    | null
  >(null);
  const [pending, startTransition] = useTransition();
  const routes = settingsUrl(projectId, 'routes');
  return (
    <form
      className="max-w-[820px]"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        if (linear && teamId === null) {
          setProblem('team');
          return;
        }
        startTransition(async () => {
          const outcome = await activateConnectAction(
            projectId,
            view.intentId,
            teamId,
            {
              name: route.name,
              match: routeMatch(route),
              briefs: route.briefs,
            },
            password,
          ).catch((): ConnectSaveOutcome => 'failed');
          if (outcome === 'ok') {
            router.push(routes);
            return;
          }
          if (outcome === 'stale-teams') {
            setTeamId(null);
            router.refresh();
          }
          setProblem(outcome);
        });
      }}
    >
      <SetupCard
        title="Review and save"
        lead={`${provider} gave access. Check where mentions will go, then save. Nothing is sent until you save.`}
      >
        <dl className="grid gap-2 rounded-md border p-4">
          <div className="grid gap-1 sm:grid-cols-[140px_minmax(0,1fr)]">
            <dt className="text-muted-foreground">Sends to</dt>
            <dd className="break-words">
              {[provider, view.account, view.target]
                .filter((part) => part !== '')
                .join(' · ')}
            </dd>
          </div>
          <div className="grid gap-1 sm:grid-cols-[140px_minmax(0,1fr)]">
            <dt className="text-muted-foreground">Project</dt>
            <dd className="break-words">{projectName}</dd>
          </div>
        </dl>
        {linear ? (
          <LinearTeamField
            projectId={projectId}
            intentId={view.intentId}
            teams={view.linearTeams}
            teamId={teamId}
            onTeam={(next) => {
              setTeamId(next);
              setProblem(null);
            }}
            disabled={pending}
          />
        ) : null}
        <div className="mt-[18px]">
          <SetupField
            id="connect-name"
            label="Name"
            value={route.name}
            disabled={pending}
            onChange={(event) => {
              setRoute((current) => ({ ...current, name: event.target.value }));
              setProblem(null);
            }}
          />
        </div>
        <RouteFilters
          route={route}
          onChange={(patch) => {
            setRoute((current) => ({ ...current, ...patch }));
            setProblem(null);
          }}
          labels={labels}
          disabled={pending}
        />
        <div className="mt-5 sm:max-w-sm">
          <SetupField
            id="connect-password"
            label="Your password"
            help="Enter your Openlisten password to save this destination."
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
            }}
          />
        </div>
        <p className="field-help mt-4">
          Saving allows this destination to receive future matching mentions
          when processing is running.
        </p>
        {problem === null ? null : (
          <p role="alert" className="mt-3 text-xs text-danger">
            {CONNECT_SAVE_PROBLEMS[problem]}
          </p>
        )}
      </SetupCard>
      <div className="mt-6 mb-12 flex flex-wrap items-center justify-end gap-3">
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={() => {
            startTransition(async () => {
              const outcome = await cancelConnectAction(
                projectId,
                view.intentId,
              ).catch(() => 'failed' as const);
              if (outcome === 'ok') {
                router.push(routes);
                return;
              }
              setProblem(outcome === 'missing' ? 'cancel-missing' : 'cancel');
            });
          }}
          className="h-8 max-sm:h-11"
        >
          Cancel without saving
        </Button>
        <Button type="submit" disabled={pending} className="h-8 max-sm:h-11">
          {pending ? 'Saving…' : 'Save destination'}
        </Button>
      </div>
    </form>
  );
}
