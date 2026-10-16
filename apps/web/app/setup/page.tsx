import { KEYWORD_GROUPS } from '@openlisten/core';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { ConfigUnavailable } from '../../components/settings/ConfigUnavailable.tsx';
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
import { connectionsData } from '../../lib/connections/connectionsData.ts';
import { costData } from '../../lib/cost/costData.ts';
import { readyPreview } from '../../lib/cost/readyPreview.ts';
import { routesData } from '../../lib/routes/routesData.ts';
import { QUIET_DAY_NAMES } from '../../lib/constants.ts';
import { setupParamsSchema } from '../../lib/schemas.ts';
import { readyConfig } from '../../lib/server/readyConfig.ts';
import { serverDb } from '../../lib/server/serverDb.ts';
import { serverPacks } from '../../lib/server/serverPacks.ts';
import { firstDraftId } from '../../lib/setup/firstDraftId.ts';
import { keywordChoices } from '../../lib/setup/keywordChoices.ts';
import { setupDraft } from '../../lib/setup/setupDraft.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { settingsUpgrade } from '../../lib/shell/settingsUpgrade.ts';
import { termRules } from '../../lib/setup/termRules.ts';

export const metadata: Metadata = { title: 'Setup' };

export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { step, project, from } = setupParamsSchema.parse(await searchParams);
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
    step === 'connections' ? await connectionsData(context, draft.id) : null;
  const ready = await readyConfig(context);
  const needsConfig = step === 'cost' || step === 'ready';
  const readyRoutes =
    step === 'ready' ? await routesData(context, draft) : null;
  const readyCost =
    step === 'ready' && ready !== null ? await costData(ready, draft.id) : null;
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
          termRules={termRules()}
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
      {needsConfig && ready === null ? (
        <ConfigUnavailable
          upgrade={await settingsUpgrade(scope.actor.operator)}
        />
      ) : null}
      {step === 'cost' && ready !== null ? (
        <CostStep draftId={draft.id} data={await costData(ready, draft.id)} />
      ) : null}
      {step === 'routes' ? (
        <RoutesStep
          draftId={draft.id}
          data={await routesData(context, draft)}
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
    </SetupFrame>
  );
}
