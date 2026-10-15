'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { fixedVendorDestination } from '../../lib/routes/fixedVendorDestination.ts';
import { routeMatch } from '../../lib/routes/routeMatch.ts';
import { routeOutput } from '../../lib/routes/routeOutput.ts';
import { routeStarted } from '../../lib/routes/routeStarted.ts';
import { routeSummary } from '../../lib/routes/routeSummary.ts';
import { saveRoutesAction } from '../../lib/routes/saveRoutesAction.ts';
import {
  EMPTY_ROUTE,
  ROUTE_PROBLEMS,
  SETUP_FORM_ID,
} from '../../lib/constants.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import type {
  RouteDraft,
  RoutesData,
  RoutesSaveOutcome,
} from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { RouteFields } from './RouteFields.tsx';
import { SetupCard } from './SetupCard.tsx';
import { SetupField } from './SetupField.tsx';
import { WizardFooter } from './WizardFooter.tsx';

export function RoutesStep({
  draftId,
  data,
}: {
  draftId: string;
  data: RoutesData;
}) {
  const router = useRouter();
  const [route, setRoute] = useState(EMPTY_ROUTE);
  const [removed, setRemoved] = useState<string[]>([]);
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<
    Exclude<RoutesSaveOutcome, 'ok'> | 'incomplete' | null
  >(null);
  const [resets, setResets] = useState(0);
  const [pending, startTransition] = useTransition();
  const output = routeOutput(route);
  const adding = output !== null;
  const changing = adding || removed.length > 0;
  const testNeedsPassword = output !== null && !fixedVendorDestination(output);
  const update = (patch: Partial<RouteDraft>) => {
    setRoute((current) => ({ ...current, ...patch }));
  };
  return (
    <form
      id={SETUP_FORM_ID}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        if (output === null && routeStarted(route)) {
          setProblem('incomplete');
          return;
        }
        const target = submitTarget(event, 'ready');
        startTransition(async () => {
          const outcome = await saveRoutesAction(draftId, {
            add:
              output === null
                ? null
                : {
                    name: route.name,
                    output,
                    match: routeMatch(route),
                    briefs: route.briefs,
                  },
            remove: removed,
            password: changing && password !== '' ? password : null,
          }).catch(() => 'failed' as const);
          if (outcome !== 'ok') {
            setProblem(outcome);
            return;
          }
          setRoute(EMPTY_ROUTE);
          setRemoved([]);
          setPassword('');
          setProblem(null);
          setResets((current) => current + 1);
          if (target === 'routes') router.refresh();
          else router.push(setupUrl(draftId, target));
        });
      }}
    >
      <SetupCard
        title="Send useful mentions where you work"
        lead="Add an output now or use the feed alone. Each route can receive the daily brief; Linear creates mention issues."
      >
        {data.canSave ? null : (
          <div role="status" className="mb-5 rounded-md bg-fill p-4">
            <b className="font-medium">Routes can’t be saved here yet</b>
            <p className="mt-1 text-muted-foreground">
              Set ENCRYPTION_KEY in .env and restart. You can continue without a
              route and use the feed alone.
            </p>
          </div>
        )}
        {data.routes.length === 0 ? null : (
          <ul className="mb-6 grid gap-2">
            {data.routes.map((saved) => {
              const removing = removed.includes(saved.id);
              return (
                <li
                  key={saved.id}
                  className="flex items-center justify-between gap-3 rounded-md border p-3"
                >
                  <div className={removing ? 'line-through' : undefined}>
                    <b className="font-semibold">
                      {routeSummary(saved, data.labels).title}
                    </b>
                    <p className="text-xs text-muted-foreground">
                      {routeSummary(saved, data.labels).detail}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={!data.canSave}
                    onClick={() => {
                      setRemoved((current) =>
                        removing
                          ? current.filter((id) => id !== saved.id)
                          : [...current, saved.id],
                      );
                    }}
                    className="h-8 text-xs text-brand max-sm:h-11"
                  >
                    {removing ? 'Keep' : 'Remove'}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <RouteFields
          key={resets}
          route={route}
          onChange={update}
          labels={data.labels}
          disabled={!data.canSave}
          password={password}
          savedDestination={false}
        />
        {changing || testNeedsPassword ? (
          <div className="mt-5 sm:max-w-sm">
            <SetupField
              id="routes-password"
              label="Admin password"
              help="Needed to add or remove routes, and to test an address other than Slack, Discord or Linear."
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
            />
          </div>
        ) : null}
        {problem === null ? null : (
          <div role="alert" className="mt-3 flex items-center gap-3">
            <p className="text-xs text-danger">{ROUTE_PROBLEMS[problem]}</p>
            {problem === 'incomplete' ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setRoute(EMPTY_ROUTE);
                  setProblem(null);
                  setResets((current) => current + 1);
                }}
                className="h-8 text-xs text-brand max-sm:h-11"
              >
                Discard route
              </Button>
            ) : null}
          </div>
        )}
      </SetupCard>
      <WizardFooter step="routes" submitLabel="Continue" disabled={pending} />
    </form>
  );
}
