'use client';

import { useState } from 'react';

import {
  CHECKBOX_CLASS,
  ROUTE_KINDS,
  ROUTE_TEST_RESULTS,
  SELECT_CLASS,
  SOURCE_NAMES,
  SOURCE_TYPES,
} from '../../lib/constants.ts';
import { routeOutput } from '../../lib/routes/routeOutput.ts';
import { testRouteAction } from '../../lib/routes/actions/testRouteAction.ts';
import type {
  LabelOption,
  RouteDraft,
  RouteTestOutcome,
} from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { Label } from '../ui/label.tsx';
import { SetupField } from './SetupField.tsx';

export function RouteFields({
  route,
  onChange,
  labels,
  disabled,
  projectId,
  password,
  savedDestination,
}: {
  route: RouteDraft;
  onChange: (patch: Partial<RouteDraft>) => void;
  labels: LabelOption[];
  disabled: boolean;
  projectId: string;
  password: string;
  savedDestination: boolean;
}) {
  const [test, setTest] = useState<RouteTestOutcome | 'pending' | null>(null);
  const output = routeOutput(route);
  const update = (patch: Partial<RouteDraft>) => {
    onChange(patch);
    setTest(null);
  };
  const placeholder = savedDestination ? 'Saved. Type to replace it.' : '';
  const field = (
    key: 'name' | 'url' | 'secret' | 'apiKey' | 'teamId' | 'minRelevance',
    label: string,
    extra: { type?: string; help?: string; destination?: boolean } = {},
  ) => (
    <SetupField
      id={`route-${key}`}
      label={label}
      type={extra.type}
      help={extra.help}
      placeholder={extra.destination === true ? placeholder : undefined}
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
            Destination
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
        {field('name', 'Route name')}
      </div>
      <div className="mt-[18px] grid gap-[18px]">
        {route.kind === 'slack' || route.kind === 'discord'
          ? field(
              'url',
              `${route.kind === 'slack' ? 'Slack' : 'Discord'} webhook URL`,
              { type: 'url', destination: true },
            )
          : null}
        {route.kind === 'webhook' ? (
          <>
            {field('url', 'Webhook URL', { type: 'url', destination: true })}
            {field('secret', 'Signing secret', {
              type: 'password',
              help: 'At least 32 characters. Stored encrypted.',
              destination: true,
            })}
          </>
        ) : null}
        {route.kind === 'linear' ? (
          <>
            {field('apiKey', 'Linear key', {
              type: 'password',
              destination: true,
            })}
            {field('teamId', 'Team id', { destination: true })}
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
            disabled={disabled}
            value={route.label}
            onChange={(event) => {
              update({ label: event.target.value });
            }}
            className={SELECT_CLASS}
          >
            <option value="">All labels</option>
            {labels.map((label) => (
              <option key={label.id} value={label.id}>
                {label.name}
              </option>
            ))}
          </select>
        </div>
        {field('minRelevance', 'Minimum relevance', {
          type: 'number',
          help: 'Leave blank to send every relevance.',
        })}
      </div>
      <div className="mt-[18px] grid content-start gap-[7px]">
        <Label htmlFor="route-source" className="leading-normal font-medium">
          Source
        </Label>
        <select
          id="route-source"
          disabled={disabled}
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
            disabled={disabled}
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
          disabled={disabled || output === null || test === 'pending'}
          onClick={() => {
            setTest('pending');
            void testRouteAction(
              projectId,
              output,
              password === '' ? null : password,
            )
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
    </>
  );
}
