'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { saveRoutesAction } from '../../lib/routes/saveRoutesAction.ts';
import { testRouteAction } from '../../lib/routes/testRouteAction.ts';
import { fixedVendorDestination } from '../../lib/routes/fixedVendorDestination.ts';
import { routeOutput } from '../../lib/routes/routeOutput.ts';
import { routeStarted } from '../../lib/routes/routeStarted.ts';
import { routeSummary } from '../../lib/routes/routeSummary.ts';
import {
  CHECKBOX_CLASS,
  EMPTY_ROUTE,
  ROUTE_KINDS,
  ROUTE_PROBLEMS,
  ROUTE_TEST_RESULTS,
  SELECT_CLASS,
  SETUP_FORM_ID,
  SOURCE_NAMES,
  SOURCE_TYPES,
} from '../../lib/constants.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import type {
  RouteDraft,
  RoutesData,
  RoutesSaveOutcome,
  RouteTestOutcome,
} from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { Label } from '../ui/label.tsx';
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
  const [test, setTest] = useState<RouteTestOutcome | 'pending' | null>(null);
  const [pending, startTransition] = useTransition();
  const output = routeOutput(route);
  const adding = output !== null;
  const changing = adding || removed.length > 0;
  const testNeedsPassword = output !== null && !fixedVendorDestination(output);
  const update = (patch: Partial<RouteDraft>) => {
    setRoute((current) => ({ ...current, ...patch }));
    setTest(null);
  };
  const field = (
    key: 'name' | 'url' | 'secret' | 'apiKey' | 'teamId' | 'minRelevance',
    label: string,
    extra: { type?: string; help?: string } = {},
  ) => (
    <SetupField
      id={`route-${key}`}
      label={label}
      type={extra.type}
      help={extra.help}
      disabled={!data.canSave}
      value={route[key]}
      onChange={(event) => {
        update({ [key]: event.target.value });
      }}
    />
  );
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
                    match: {
                      ...(route.label === '' ? {} : { label: route.label }),
                      ...(route.source === '' ? {} : { source: route.source }),
                      minRelevance: Number(route.minRelevance),
                    },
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
          setTest(null);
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
                    <b className="font-semibold">{routeSummary(saved).title}</b>
                    <p className="text-xs text-muted-foreground">
                      {routeSummary(saved).detail}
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
        <div className="grid gap-[18px] lg:grid-cols-2 lg:gap-6">
          <div className="grid content-start gap-[7px]">
            <Label htmlFor="route-kind" className="leading-normal font-medium">
              Destination
            </Label>
            <select
              id="route-kind"
              disabled={!data.canSave}
              value={route.kind}
              onChange={(event) => {
                update({
                  kind:
                    ROUTE_KINDS.find(
                      (kind) => kind.value === event.target.value,
                    )?.value ?? 'slack',
                  url: '',
                  secret: '',
                  apiKey: '',
                  teamId: '',
                });
              }}
              className={SELECT_CLASS}
            >
              {ROUTE_KINDS.map((kind) => (
                <option key={kind.value} value={kind.value}>
                  {kind.label}
                </option>
              ))}
            </select>
          </div>
          {field('name', 'Route name')}
        </div>
        <div className="mt-[18px] grid gap-[18px]">
          {route.kind === 'slack' || route.kind === 'discord'
            ? field(
                'url',
                `${route.kind === 'slack' ? 'Slack' : 'Discord'} webhook URL`,
                { type: 'url' },
              )
            : null}
          {route.kind === 'webhook' ? (
            <>
              {field('url', 'Webhook URL', { type: 'url' })}
              {field('secret', 'Signing secret', {
                type: 'password',
                help: 'At least 32 characters. Stored encrypted.',
              })}
            </>
          ) : null}
          {route.kind === 'linear' ? (
            <>
              {field('apiKey', 'Linear key', { type: 'password' })}
              {field('teamId', 'Team id')}
            </>
          ) : null}
        </div>
        <div className="mt-[18px] grid gap-[18px] lg:grid-cols-2 lg:gap-6">
          <div className="grid content-start gap-[7px]">
            <Label htmlFor="route-label" className="leading-normal font-medium">
              Label
            </Label>
            <select
              id="route-label"
              disabled={!data.canSave}
              value={route.label}
              onChange={(event) => {
                update({ label: event.target.value });
              }}
              className={SELECT_CLASS}
            >
              <option value="">All labels</option>
              {data.labels.map((label) => (
                <option key={label.id} value={label.id}>
                  {label.name}
                </option>
              ))}
            </select>
          </div>
          {field('minRelevance', 'Minimum relevance', { type: 'number' })}
        </div>
        <div className="mt-[18px] grid content-start gap-[7px]">
          <Label htmlFor="route-source" className="leading-normal font-medium">
            Source
          </Label>
          <select
            id="route-source"
            disabled={!data.canSave}
            value={route.source}
            onChange={(event) => {
              update({ source: event.target.value });
            }}
            className={SELECT_CLASS}
          >
            <option value="">All sources</option>
            {SOURCE_TYPES.map((type) => (
              <option key={type} value={type}>
                {SOURCE_NAMES[type]}
              </option>
            ))}
          </select>
        </div>
        {route.kind === 'linear' ? null : (
          <label className="flex items-center gap-2 py-2.5">
            <input
              type="checkbox"
              checked={route.briefs}
              disabled={!data.canSave}
              onChange={(event) => {
                update({ briefs: event.target.checked });
              }}
              className={CHECKBOX_CLASS}
            />
            Send the daily brief to this route
          </label>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={output === null || test === 'pending'}
            onClick={() => {
              setTest('pending');
              void testRouteAction(output, password === '' ? null : password)
                .catch(() => 'failed' as const)
                .then(setTest);
            }}
            className="h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
          >
            Send a test message
          </Button>
          <span
            aria-live="polite"
            className={
              test === 'ok'
                ? 'text-xs text-brand'
                : 'text-xs text-muted-foreground'
            }
          >
            {test === null
              ? route.kind === 'linear'
                ? 'Checks the team. Creates no issue.'
                : 'Sends a real test message here.'
              : ROUTE_TEST_RESULTS[test]}
          </span>
        </div>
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
                  setTest(null);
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
