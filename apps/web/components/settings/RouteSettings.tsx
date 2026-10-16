'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { EMPTY_ROUTE, ROUTE_EDIT_PROBLEMS } from '../../lib/constants.ts';
import { routeDraft } from '../../lib/routes/routeDraft.ts';
import { routeMatch } from '../../lib/routes/routeMatch.ts';
import { routeOutput } from '../../lib/routes/routeOutput.ts';
import { routePatch } from '../../lib/routes/routePatch.ts';
import { saveRouteAction } from '../../lib/routes/actions/saveRouteAction.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type {
  LabelOption,
  RouteChange,
  RouteDraft,
  RouteSaveOutcome,
  SavedRoute,
} from '../../lib/types.ts';
import { RouteFields } from '../setup/RouteFields.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { Button } from '../ui/button.tsx';
import { SettingsEditor } from './SettingsEditor.tsx';

export function RouteSettings({
  projectId,
  saved,
  labels,
  canSave,
}: {
  projectId: string;
  saved: SavedRoute | null;
  labels: LabelOption[];
  canSave: boolean;
}) {
  const router = useRouter();
  const [route, setRoute] = useState(
    saved === null ? EMPTY_ROUTE : routeDraft(saved),
  );
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<
    Exclude<RouteSaveOutcome, 'ok'> | 'incomplete' | null
  >(null);
  const [pending, startTransition] = useTransition();
  const kindChanged = saved !== null && route.kind !== saved.kind;
  const submit = (change: RouteChange) => {
    startTransition(async () => {
      const outcome = await saveRouteAction(
        projectId,
        change,
        password === '' ? null : password,
      ).catch(() => 'failed' as const);
      if (outcome !== 'ok') {
        setProblem(outcome);
        return;
      }
      router.push(settingsUrl(projectId, 'routes'));
    });
  };
  return (
    <SettingsEditor
      projectId={projectId}
      title={saved === null ? 'Add a route' : 'Edit route'}
      lead="Send useful mentions where you work. Each route can receive the daily brief; Linear creates mention issues."
      problem={problem === null ? null : ROUTE_EDIT_PROBLEMS[problem]}
      pending={pending}
      saveDisabled={!canSave}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const output = routeOutput(route);
        if (saved === null) {
          if (output === null) {
            setProblem('incomplete');
            return;
          }
          submit({
            op: 'add',
            route: {
              name: route.name,
              output,
              match: routeMatch(route),
              briefs: route.briefs,
            },
          });
          return;
        }
        if (kindChanged && output === null) {
          setProblem('incomplete');
          return;
        }
        submit({
          op: 'update',
          id: saved.id,
          name: route.name,
          match: routeMatch(route),
          briefs: route.briefs,
          output: routePatch(route),
        });
      }}
    >
      <RouteFields
        route={route}
        onChange={(patch: Partial<RouteDraft>) => {
          setRoute((current) => ({ ...current, ...patch }));
          setProblem(null);
        }}
        labels={labels}
        disabled={!canSave}
        projectId={projectId}
        password={password}
        savedDestination={saved !== null && !kindChanged}
      />
      <div className="mt-5 sm:max-w-sm">
        <SetupField
          id="route-password"
          label="Your password"
          help="Needed to add, change or remove a route, and to test an address other than Slack, Discord or Linear."
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
      </div>
      {saved === null ? null : (
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={() => {
            submit({ op: 'remove', id: saved.id });
          }}
          className="mt-4 h-8 px-0 text-xs text-danger hover:bg-transparent max-sm:h-11"
        >
          Remove this route
        </Button>
      )}
    </SettingsEditor>
  );
}
