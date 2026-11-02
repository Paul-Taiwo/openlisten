'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  DISCONNECT_HELP,
  DISCONNECT_UNREADABLE_HELP,
  EMPTY_ROUTE,
  OAUTH_PROVIDER_NAMES,
  REMOVAL_NOTICES,
  REMOVED_TOAST,
  ROUTE_EDIT_PROBLEMS,
  ROUTE_SAVE_REASON,
} from '../../lib/constants.ts';
import { abandonUrl } from '../../lib/routes/abandonUrl.ts';
import { routeDraft } from '../../lib/routes/routeDraft.ts';
import { routeMatch } from '../../lib/routes/routeMatch.ts';
import { routeOutput } from '../../lib/routes/routeOutput.ts';
import { routePatch } from '../../lib/routes/routePatch.ts';
import { saveRouteAction } from '../../lib/routes/actions/saveRouteAction.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import { usePasswordConfirm } from '../../hooks/auth/usePasswordConfirm.ts';
import type {
  LabelOption,
  RouteChange,
  RouteDraft,
  RouteSaveOutcome,
  SavedRoute,
} from '../../lib/types.ts';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { RouteFields } from '../setup/RouteFields.tsx';
import { RouteFilters } from '../setup/RouteFilters.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { useSaveResult } from '../toast/useSaveResult.ts';
import { useToast } from '../toast/useToast.ts';
import { Button } from '../ui/button.tsx';
import { ConnectedRouteTest } from './ConnectedRouteTest.tsx';
import { SettingsEditor } from './SettingsEditor.tsx';

export function RouteSettings({
  projectId,
  saved,
  labels,
  canSave,
  kind,
}: {
  projectId: string;
  saved: SavedRoute | null;
  labels: LabelOption[];
  canSave: boolean;
  kind?: RouteDraft['kind'];
}) {
  const router = useRouter();
  const toast = useToast();
  const report = useSaveResult<RouteSaveOutcome | 'incomplete'>(
    ROUTE_EDIT_PROBLEMS,
  );
  const [route, setRoute] = useState(
    saved === null
      ? { ...EMPTY_ROUTE, kind: kind ?? EMPTY_ROUTE.kind }
      : routeDraft(saved),
  );
  const connection = saved?.connection ?? null;
  const confirm = usePasswordConfirm();
  const [problem, setProblem] = useState<Exclude<
    RouteSaveOutcome,
    'ok'
  > | null>(null);
  const [pending, startTransition] = useTransition();
  const kindChanged = saved !== null && route.kind !== saved.kind;
  const submit = (change: RouteChange, action: string) => {
    startTransition(() =>
      confirm.run({
        askFirst: false,
        reason: ROUTE_SAVE_REASON,
        action,
        attempt: async (password) => {
          const outcome = await saveRouteAction(
            projectId,
            change,
            password,
          ).catch(() => 'failed' as const);
          if (outcome === 'password') return 'password';
          if (
            change.op === 'remove' &&
            (outcome === 'manual' ||
              outcome === 'manual-slack' ||
              outcome === 'manual-linear' ||
              outcome === 'manual-unreadable')
          )
            toast(REMOVAL_NOTICES[outcome], 'warning');
          else if (change.op === 'remove' && outcome === 'ok')
            toast(
              connection?.provider === 'discord'
                ? REMOVAL_NOTICES.disconnected
                : REMOVED_TOAST,
              connection?.provider === 'discord' ? 'info' : 'success',
            );
          else {
            report(outcome);
            if (outcome !== 'ok') {
              setProblem(outcome);
              return 'done';
            }
          }
          router.push(settingsUrl(projectId, 'routes'));
          return 'done';
        },
      }),
    );
  };
  return (
    <>
      <SettingsEditor
        projectId={projectId}
        title={saved === null ? 'Add a destination' : 'Edit destination'}
        lead={
          connection === null
            ? 'Choose a destination, then decide which mentions it receives. Slack, Discord and webhooks can also receive the daily brief. Linear creates an issue for each mention.'
            : 'Decide which mentions this connected destination receives. To send somewhere else, disconnect it and connect again.'
        }
        pending={pending}
        saveDisabled={!canSave}
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          const output = routeOutput(route);
          if (saved === null) {
            if (output === null) {
              report('incomplete');
              return;
            }
            submit(
              {
                op: 'add',
                route: {
                  name: route.name,
                  output,
                  match: routeMatch(route),
                  briefs: route.briefs,
                },
              },
              'Save',
            );
            return;
          }
          if (kindChanged && output === null) {
            report('incomplete');
            return;
          }
          submit(
            {
              op: 'update',
              id: saved.id,
              name: route.name,
              match: routeMatch(route),
              briefs: route.briefs,
              output: routePatch(route),
            },
            'Save',
          );
        }}
      >
        {connection === null ? (
          <RouteFields
            route={route}
            onChange={(patch: Partial<RouteDraft>) => {
              setRoute((current) => ({ ...current, ...patch }));
              setProblem(null);
            }}
            labels={labels}
            disabled={!canSave}
            projectId={projectId}
            confirm={confirm}
            savedId={saved !== null && !kindChanged ? saved.id : null}
          />
        ) : (
          <>
            <dl className="grid gap-1 rounded-md border p-4 sm:grid-cols-[140px_minmax(0,1fr)]">
              <dt className="text-muted-foreground">Sends to</dt>
              <dd className="break-words">
                {[
                  OAUTH_PROVIDER_NAMES[connection.provider],
                  connection.account,
                  connection.target,
                ]
                  .filter((part) => part !== '')
                  .join(' · ')}
              </dd>
            </dl>
            <div className="mt-[18px]">
              <SetupField
                id="route-name"
                label="Name"
                disabled={!canSave}
                value={route.name}
                onChange={(event) => {
                  setRoute((current) => ({
                    ...current,
                    name: event.target.value,
                  }));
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
              disabled={!canSave}
            />
          </>
        )}
        {connection !== null && saved !== null ? (
          <ConnectedRouteTest
            projectId={projectId}
            routeId={saved.id}
            provider={connection.provider}
            disabled={!canSave || connection.health !== 'connected'}
          />
        ) : null}
        {saved === null ? null : (
          <div className="mt-4">
            {connection === null ? null : (
              <p className="field-help">
                {connection.health === 'unreadable'
                  ? DISCONNECT_UNREADABLE_HELP
                  : DISCONNECT_HELP[connection.provider]}
                {connection.configurationUrl === null ? null : (
                  <>
                    {' '}
                    <a
                      href={connection.configurationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      referrerPolicy="no-referrer"
                      className="font-medium text-brand underline underline-offset-2"
                    >
                      Open Slack configuration
                    </a>
                  </>
                )}
              </p>
            )}
            {connection?.provider === 'linear' &&
            (problem === 'needs-resolution' ||
              (connection.health === 'needs-resolution' &&
                connection.closed)) ? (
              <p className="field-help">
                <Link
                  href={abandonUrl(projectId, saved.id)}
                  className="font-medium text-brand underline underline-offset-2"
                >
                  Disconnect anyway
                </Link>
              </p>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                submit(
                  { op: 'remove', id: saved.id },
                  connection === null ? 'Remove' : 'Disconnect',
                );
              }}
              className="h-8 px-0 text-xs text-danger hover:bg-transparent max-sm:h-11"
            >
              {connection === null
                ? 'Remove this destination'
                : 'Disconnect this destination'}
            </Button>
          </div>
        )}
      </SettingsEditor>
      <PasswordConfirmDialog state={confirm.dialog} />
    </>
  );
}
