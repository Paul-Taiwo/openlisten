import { classifySettings, nextMonthStart, roleAllows } from '@openlisten/core';
import type { Metadata } from 'next';

import { AutoRefresh } from '../../components/AutoRefresh.tsx';
import { BudgetAlert } from '../../components/budget/BudgetAlert.tsx';
import { BudgetCardView } from '../../components/budget/BudgetCardView.tsx';
import { DraftSpend } from '../../components/budget/DraftSpend.tsx';
import { RecordedSpendView } from '../../components/budget/RecordedSpendView.tsx';
import { SettingsPausedNotice } from '../../components/budget/SettingsPausedNotice.tsx';
import { EmptyState } from '../../components/EmptyState.tsx';
import { PageHeading } from '../../components/PageHeading.tsx';
import { ConfigUnavailable } from '../../components/settings/ConfigUnavailable.tsx';
import { ScopeNote } from '../../components/settings/ScopeNote.tsx';
import { AppShell } from '../../components/shell/AppShell.tsx';
import { NoWorkspace } from '../../components/shell/NoWorkspace.tsx';
import { getBudget } from '../../lib/budget/queries/getBudget.ts';
import { recordedSpend } from '../../lib/budget/recordedSpend.ts';
import {
  BUDGET_REFRESH_MS,
  CAPS_READ_ONLY,
  CAPS_REASON_ID,
  NON_BREAKING_HYPHEN,
} from '../../lib/constants.ts';
import { formatCents } from '../../lib/format/formatCents.ts';
import { formatDate } from '../../lib/format/formatDate.ts';
import { plural } from '../../lib/format/plural.ts';
import { pageProject } from '../../lib/projects/pageProject.ts';
import { projectParamSchema } from '../../lib/schemas.ts';
import { readyConfig } from '../../lib/server/readyConfig.ts';
import { serverDb } from '../../lib/server/serverDb.ts';
import { settingsDb } from '../../lib/server/settingsDb.ts';
import { firstDraftId } from '../../lib/setup/firstDraftId.ts';
import { shellData } from '../../lib/shell/shellData.ts';

export const metadata: Metadata = { title: 'Budget' };

export default async function BudgetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const now = new Date();
  const { project } = projectParamSchema.parse(await searchParams);
  const page = await pageProject('read', project);
  if (page === null) return <NoWorkspace title="Budget" />;
  const { choice } = page;
  const { context } = page.scope;
  const shell = await shellData(page.scope, choice, now);
  const { current } = choice;
  const ready = await readyConfig(context);
  const data =
    current === null || ready === null
      ? null
      : await getBudget(ready, current.id, now);
  const draftId = await firstDraftId(serverDb(), context.workspaceId);
  const scope = await settingsDb(context);
  const health = await classifySettings(
    scope.db,
    process.env,
    scope.workspaceId,
  );
  const paused =
    scope.state !== 'ready' ||
    health.status === 'damaged' ||
    health.status === 'locked' ||
    health.status === 'import-required';
  const draftCards =
    draftId === null || ready === null
      ? []
      : (await getBudget(ready, draftId, now)).cards.filter(
          (card) => card.provider === 'llm' || card.spentUsd > 0,
        );
  const empty = data === null ? true : !data.recorded;
  const canEdit = roleAllows(context.role, 'manage-settings');
  return (
    <AppShell shell={shell} title="Budget">
      <AutoRefresh everyMs={BUDGET_REFRESH_MS} />
      <div className="w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8">
        <PageHeading
          title="Budget"
          description="Stay informed without surprises."
          aside={
            <span className="rounded-sm bg-fill px-2 py-1 text-xs leading-[1.4] font-medium">
              {formatDate(now, 'UTC', { month: 'long', year: 'numeric' })}
            </span>
          }
        />
        {paused ? <SettingsPausedNotice draftId={draftId} /> : null}
        {canEdit || data === null ? null : (
          <ScopeNote id={CAPS_REASON_ID}>{CAPS_READ_ONLY}</ScopeNote>
        )}
        {ready === null
          ? null
          : draftCards.map((card) => (
              <DraftSpend
                key={card.provider}
                card={card}
                warningPercent={ready.config.BUDGET_WARNING_PERCENT}
              />
            ))}
        {ready === null && current !== null ? (
          <RecordedSpendView data={await recordedSpend(current.id, now)} />
        ) : ready === null ? (
          <ConfigUnavailable upgrade={shell.upgrade} />
        ) : current === null || data === null || empty ? (
          <EmptyState
            illustration="first-listen"
            title="No paid requests recorded yet"
            body="Your caps are set. This page fills in after the first X or hosted LLM request."
          />
        ) : (
          <>
            {data.cards
              .filter((card) => !card.local && (card.warning || card.exhausted))
              .map((card) => (
                <BudgetAlert key={card.provider} card={card} />
              ))}
            <div className="mb-8 grid gap-4 sm:grid-cols-2 wide:gap-6">
              {data.cards.map((card) => (
                <BudgetCardView
                  key={card.provider}
                  projectId={current.id}
                  card={card}
                  now={now}
                  resetsOn={nextMonthStart(now)}
                  warningPercent={ready.config.BUDGET_WARNING_PERCENT}
                  canEdit={canEdit}
                />
              ))}
            </div>
            <div className="mb-4">
              <h2 className="text-lg leading-[1.4] font-semibold">
                X cost by query
              </h2>
              <p className="mt-[5px] text-xs text-muted-foreground">
                Current month, including surge requests
              </p>
            </div>
            <div className="spend-table">
              <table className="w-full table-fixed text-left">
                <thead className="bg-fill text-xs text-muted-foreground">
                  <tr>
                    <th className="w-[38.6%] px-4 py-3 font-medium max-sm:w-1/2 max-sm:px-3">
                      Query
                    </th>
                    <th className="w-[16%] px-4 py-3 font-medium max-sm:w-1/4 max-sm:px-3">
                      Spent
                    </th>
                    <th className="w-[21.5%] px-4 py-3 font-medium max-sm:w-1/4 max-sm:px-3">
                      Projection
                    </th>
                    <th className="px-4 py-3 font-medium max-sm:hidden">
                      Poll interval
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.queries.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="border-t p-4 text-muted-foreground"
                      >
                        No X spend this month.
                      </td>
                    </tr>
                  ) : (
                    data.queries.map((row) => (
                      <tr key={row.query}>
                        <td className="border-t p-4 font-bold break-words max-sm:p-3">
                          {row.query.replaceAll('-', NON_BREAKING_HYPHEN)}
                        </td>
                        <td className="spend-cell">
                          {formatCents(row.spentUsd)}
                        </td>
                        <td className="spend-cell">
                          {formatCents(row.projectedUsd)}
                        </td>
                        <td className="border-t p-4 max-sm:hidden">
                          {data.pollIntervalMinutes === null
                            ? 'Off'
                            : plural(
                                data.pollIntervalMinutes,
                                'minute',
                                'minutes',
                              )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <p className="py-3 text-xs text-muted-foreground">
              Projections are estimates based on recorded spend. Actual request
              costs still pass the cap check.
            </p>
          </>
        )}
      </div>
    </AppShell>
  );
}
