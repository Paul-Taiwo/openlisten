'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { routeMatch } from '../../lib/routes/routeMatch.ts';
import { routeOutput } from '../../lib/routes/routeOutput.ts';
import { routeStarted } from '../../lib/routes/routeStarted.ts';
import { routeSummary } from '../../lib/routes/routeSummary.ts';
import { saveRoutesAction } from '../../lib/routes/actions/saveRoutesAction.ts';
import {
  CONNECT_RESULT_NOTICES,
  EMPTY_ROUTE,
  ROUTE_PROBLEMS,
  ROUTES_ADD_REASON,
  SETUP_FORM_ID,
} from '../../lib/constants.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { usePasswordConfirm } from '../../hooks/auth/usePasswordConfirm.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import type {
  ConnectResult,
  RouteDraft,
  RoutesData,
  RoutesSaveOutcome,
} from '../../lib/types.ts';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { ConnectButton } from '../settings/ConnectButton.tsx';
import { Button } from '../ui/button.tsx';
import { RouteFields } from './RouteFields.tsx';
import { SetupCard } from './SetupCard.tsx';
import { WizardFooter } from './WizardFooter.tsx';
import { RoutesNotice } from './RoutesNotice.tsx';

export function RoutesStep({
  draftId,
  data,
  connect,
}: {
  draftId: string;
  data: RoutesData;
  connect?: ConnectResult;
}) {
  const router = useRouter();
  const [route, setRoute] = useState(EMPTY_ROUTE);
  const [removed, setRemoved] = useState<string[]>([]);
  const confirm = usePasswordConfirm();
  const [problem, setProblem] = useState<
    Exclude<RoutesSaveOutcome, 'ok'> | 'incomplete' | null
  >(null);
  const [resets, setResets] = useState(0);
  const [pending, startTransition] = useTransition();
  const output = routeOutput(route);
  const connectable = data.canSave
    ? data.connect.filter((card) => card.availability === 'ready')
    : [];
  const update = (patch: Partial<RouteDraft>) => {
    setRoute((current) => ({ ...current, ...patch }));
  };
  return (
    <>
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
          startTransition(() =>
            confirm.run({
              askFirst: false,
              reason: ROUTES_ADD_REASON,
              action: target === 'ready' ? 'Continue' : 'Save',
              attempt: async (password) => {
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
                  password,
                }).catch(() => 'failed' as const);
                if (outcome === 'password') return 'password';
                if (outcome !== 'ok') {
                  setProblem(outcome);
                  return 'done';
                }
                setRoute(EMPTY_ROUTE);
                setRemoved([]);
                setProblem(null);
                setResets((current) => current + 1);
                if (target === 'routes') router.refresh();
                else router.push(setupUrl(draftId, target));
                return 'done';
              },
            }),
          );
        }}
      >
        <SetupCard
          title="Send useful mentions where you work"
          lead="Add an output now or use the feed alone. Slack, Discord and webhooks can also receive the daily brief. Linear creates an issue for each mention."
        >
          {connect === undefined ? null : (
            <p role="status" className="mb-5 rounded-md bg-fill p-4">
              {CONNECT_RESULT_NOTICES[connect]}
            </p>
          )}
          <RoutesNotice blocked={data.blocked} repairs={data.routeRepairs} />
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
                      disabled={!data.canRemove}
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
          {connectable.length === 0 ? null : (
            <div className="mb-6 grid gap-2.5 border-b pb-6">
              <p className="font-medium">Connect an app</p>
              <div className="flex flex-wrap items-center gap-3">
                {connectable.map((card) => (
                  <ConnectButton
                    key={card.provider}
                    projectId={draftId}
                    provider={card.provider}
                  />
                ))}
              </div>
              <p className="field-help">Or set one up manually below.</p>
            </div>
          )}
          <RouteFields
            key={resets}
            route={route}
            onChange={update}
            labels={data.labels}
            disabled={!data.canSave}
            projectId={draftId}
            confirm={confirm}
            savedId={null}
          />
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
                  Discard destination
                </Button>
              ) : null}
            </div>
          )}
        </SetupCard>
        <WizardFooter step="routes" submitLabel="Continue" disabled={pending} />
      </form>
      <PasswordConfirmDialog state={confirm.dialog} />
    </>
  );
}
