'use client';

import { useState } from 'react';

import {
  LINEAR_CHECK_RESULTS,
  ROUTE_KINDS,
  ROUTE_SAVED_DESTINATION_HELP,
  ROUTE_TEST_HINTS,
  ROUTE_TEST_INCOMPLETE,
  ROUTE_TEST_REASON,
  ROUTE_TEST_RESULTS,
  SELECT_CLASS,
} from '../../lib/constants.ts';
import { routeOutput } from '../../lib/routes/routeOutput.ts';
import { testRouteAction } from '../../lib/routes/actions/testRouteAction.ts';
import { testSavedRouteAction } from '../../lib/routes/actions/testSavedRouteAction.ts';
import type {
  LabelOption,
  PasswordConfirm,
  RouteDraft,
  RouteTestOutcome,
} from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { Label } from '../ui/label.tsx';
import { RouteFilters } from './RouteFilters.tsx';
import { SetupField } from './SetupField.tsx';

export function RouteFields({
  route,
  onChange,
  labels,
  disabled,
  projectId,
  confirm,
  savedId,
}: {
  route: RouteDraft;
  onChange: (patch: Partial<RouteDraft>) => void;
  labels: LabelOption[];
  disabled: boolean;
  projectId: string;
  confirm: PasswordConfirm;
  savedId: string | null;
}) {
  const [test, setTest] = useState<RouteTestOutcome | 'pending' | null>(null);
  const output = routeOutput(route);
  const savedDestination = savedId !== null;
  const testsSaved =
    savedId !== null &&
    [route.url, route.secret, route.apiKey, route.teamId].every(
      (value) => value === '',
    );
  const testLabel =
    route.kind === 'linear' ? 'Check team' : 'Send test message';
  const update = (patch: Partial<RouteDraft>) => {
    onChange(patch);
    setTest(null);
  };
  const field = (
    key: 'name' | 'url' | 'secret' | 'apiKey' | 'teamId' | 'minRelevance',
    label: string,
    extra: { type?: string; help?: string; destination?: boolean } = {},
  ) => (
    <SetupField
      id={`route-${key}`}
      label={label}
      type={extra.type}
      help={
        extra.destination === true && savedDestination
          ? `${extra.help ?? ''} ${ROUTE_SAVED_DESTINATION_HELP}`.trim()
          : extra.help
      }
      disabled={disabled}
      value={route[key]}
      onChange={(event) => {
        update({ [key]: event.target.value });
      }}
    />
  );
  return (
    <>
      <div className="grid gap-[18px] lg:grid-cols-2 lg:gap-6">
        <div className="grid content-start gap-[7px]">
          <Label htmlFor="route-kind" className="leading-normal font-medium">
            Send to
          </Label>
          <select
            id="route-kind"
            disabled={disabled}
            value={route.kind}
            onChange={(event) => {
              update({
                kind:
                  ROUTE_KINDS.find((kind) => kind.value === event.target.value)
                    ?.value ?? 'slack',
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
        {field('name', 'Name')}
      </div>
      <div className="mt-[18px] grid gap-[18px]">
        {route.kind === 'slack' || route.kind === 'discord'
          ? field(
              'url',
              `${route.kind === 'slack' ? 'Slack' : 'Discord'} webhook URL`,
              {
                type: 'url',
                help: `Create ${route.kind === 'slack' ? 'an incoming webhook' : 'a webhook'} for the channel you want to use, then paste its URL here. Treat the URL like a password.`,
                destination: true,
              },
            )
          : null}
        {route.kind === 'webhook' ? (
          <>
            {field('url', 'Webhook URL', {
              type: 'url',
              help: 'Enter the address that should receive mentions.',
              destination: true,
            })}
            {field('secret', 'Signing secret', {
              type: 'password',
              help: 'A secret your receiver can use to verify each request. Use at least 32 characters. Stored encrypted.',
              destination: true,
            })}
          </>
        ) : null}
        {route.kind === 'linear' ? (
          <>
            {field('apiKey', 'Linear API key', {
              type: 'password',
              help: 'Use an API key with access to the team that should receive issues.',
              destination: true,
            })}
            {field('teamId', 'Team ID', { destination: true })}
          </>
        ) : null}
      </div>
      <RouteFilters
        route={route}
        onChange={update}
        labels={labels}
        disabled={disabled}
      />
      <div className="mt-1 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={
            disabled || (output === null && !testsSaved) || test === 'pending'
          }
          onClick={() => {
            if (testsSaved) {
              setTest('pending');
              void testSavedRouteAction(projectId, savedId)
                .catch(() => 'failed' as const)
                .then(setTest);
              return;
            }
            void confirm.run({
              askFirst: true,
              reason: ROUTE_TEST_REASON,
              action: testLabel,
              attempt: async (password) => {
                setTest('pending');
                const outcome = await testRouteAction(
                  projectId,
                  output,
                  password,
                ).catch(() => 'failed' as const);
                if (outcome === 'password') {
                  setTest(null);
                  return 'password';
                }
                setTest(outcome);
                return 'done';
              },
            });
          }}
          className="h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
        >
          {testLabel}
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
            ? output === null && !testsSaved
              ? ROUTE_TEST_INCOMPLETE
              : ROUTE_TEST_HINTS[route.kind]
            : route.kind === 'linear' && (test === 'pending' || test === 'ok')
              ? LINEAR_CHECK_RESULTS[test]
              : ROUTE_TEST_RESULTS[test]}
        </span>
      </div>
    </>
  );
}
