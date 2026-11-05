import { KEYWORD_GROUPS, roleAllows } from '@openlisten/core';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { DeleteDialog } from '../../components/accounts/DeleteDialog.tsx';
import { ConfigUnavailable } from '../../components/settings/ConfigUnavailable.tsx';
import { ConnectReview } from '../../components/settings/ConnectReview.tsx';
import { ConnectionsStep } from '../../components/setup/ConnectionsStep.tsx';
import { CostStep } from '../../components/setup/CostStep.tsx';
import { KeywordsStep } from '../../components/setup/KeywordsStep.tsx';
import { ProductStep } from '../../components/setup/ProductStep.tsx';
import { ReadyStep } from '../../components/setup/ReadyStep.tsx';
import { RoutesStep } from '../../components/setup/RoutesStep.tsx';
import { RegionStep } from '../../components/setup/RegionStep.tsx';
import { SetupFrame } from '../../components/setup/SetupFrame.tsx';
import { NoWorkspace } from '../../components/shell/NoWorkspace.tsx';
import { pageScope } from '../../lib/auth/pageScope.ts';
import { getConnections } from '../../lib/connections/queries/getConnections.ts';
import { getCost } from '../../lib/cost/queries/getCost.ts';
import { getStagedConnect } from '../../lib/oauth/queries/getStagedConnect.ts';
import { readyPreview } from '../../lib/cost/readyPreview.ts';
import { getRoutes } from '../../lib/routes/queries/getRoutes.ts';
import { QUIET_DAY_NAMES } from '../../lib/constants.ts';
import { setupParamsSchema } from '../../lib/schemas.ts';
import { readyConfig } from '../../lib/server/readyConfig.ts';
import { serverDb } from '../../lib/server/serverDb.ts';
import { serverPacks } from '../../lib/server/serverPacks.ts';
import { firstDraftId } from '../../lib/setup/firstDraftId.ts';
import { keywordChoices } from '../../lib/setup/keywordChoices.ts';
import { setupDraft } from '../../lib/setup/setupDraft.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { currentPlanLimits } from '../../lib/plans/currentPlanLimits.ts';
import { termRules } from '../../lib/setup/termRules.ts';

export const metadata: Metadata = { title: 'Setup' };

export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { step, project, from, connect, intent } = setupParamsSchema.parse(
    await searchParams,
  );
  const scope = await pageScope('manage-project', project ?? null);
  if (scope === null) return <NoWorkspace title="Setup" />;
  const { context } = scope;
  if (project === undefined) {
    const draftId = await firstDraftId(serverDb(), context.workspaceId);
    if (draftId !== null) redirect(setupUrl(draftId, step));
    if (step !== 'product') redirect(setupUrl(null, 'product'));
    return (
      <SetupFrame step="product" draftId={null}>
        <ProductStep draft={null} workspaceId={context.workspaceId} />
      </SetupFrame>
    );
  }
  const draft = await setupDraft(context.workspaceId, project);
  if (draft === null) notFound();
  const packs = await serverPacks();
  const connections =
    step === 'connections' ? await getConnections(context, draft.id) : null;
  const ready = await readyConfig(context);
  const needsConfig = step === 'cost' || step === 'ready';
  const readyRoutes = step === 'ready' ? await getRoutes(context, draft) : null;
  const staged =
    step === 'routes' &&
    intent !== undefined &&
    roleAllows(context.role, 'manage-routes')
      ? await getStagedConnect(context, draft.id, intent)
      : null;
  if (intent !== undefined && staged === null)
    redirect(setupUrl(draft.id, 'routes'));
  const readyCost =
    step === 'ready' && ready !== null ? await getCost(ready, draft.id) : null;
  return (
    <SetupFrame step={step} draftId={draft.id}>
      {step === 'product' ? (
        <ProductStep draft={draft} workspaceId={context.workspaceId} />
      ) : null}
      {step === 'keywords' ? (
        <KeywordsStep
          draftId={draft.id}
          initial={await keywordChoices(draft.id)}
          groups={KEYWORD_GROUPS}
          termRules={termRules(await currentPlanLimits(context.workspaceId))}
        />
      ) : null}
      {step === 'region' ? (
        <RegionStep
          draftId={draft.id}
          packs={packs.map(({ id, name, description }) => ({
            id,
            name,
            description,
            installed: true,
          }))}
          chosen={draft.packs}
        />
      ) : null}
      {connections === null ? null : (
        <ConnectionsStep
          key={connections.revision}
          draftId={draft.id}
          data={connections}
          returnTo={from ?? 'cost'}
        />
      )}
      {needsConfig && ready === null ? <ConfigUnavailable /> : null}
      {step === 'cost' && ready !== null ? (
        <CostStep draftId={draft.id} data={await getCost(ready, draft.id)} />
      ) : null}
      {step === 'routes' && staged !== null ? (
        <ConnectReview
          projectId={draft.id}
          projectName={draft.name}
          draft
          doneUrl={setupUrl(draft.id, 'routes')}
          view={staged}
          labels={(await getRoutes(context, draft)).labels}
        />
      ) : null}
      {step === 'routes' && staged === null ? (
        <RoutesStep
          draftId={draft.id}
          data={await getRoutes(context, draft)}
          connect={connect}
        />
      ) : null}
      {ready === null || readyRoutes === null || readyCost === null ? null : (
        <ReadyStep
          draft={draft}
          packNames={packs
            .filter((pack) => draft.packs.includes(pack.id))
            .map((pack) => pack.name)}
          cost={readyCost}
          preview={
            readyCost.xReady
              ? await readyPreview(ready, draft.id, new Date())
              : null
          }
          routes={readyRoutes.routes}
          routeLabels={readyRoutes.labels}
          briefSchedule={`${ready.config.BRIEF_TIME} · ${ready.config.BRIEF_TIMEZONE} · ${QUIET_DAY_NAMES[ready.config.BRIEF_QUIET_DAY]}`}
        />
      )}
      <div className="mb-12 flex justify-end">
        <DeleteDialog
          target={{
            kind: 'project',
            projectId: draft.id,
            name: draft.name,
            variant: 'setup',
          }}
        />
      </div>
    </SetupFrame>
  );
}
