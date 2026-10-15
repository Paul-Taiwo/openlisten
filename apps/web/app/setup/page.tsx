import { KEYWORD_GROUPS, X_HANDLE_PATTERN } from '@openlisten/core';
import { KEYWORD_TERM_MAX_LENGTH, KEYWORD_TERM_PATTERN } from '@openlisten/llm';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { ConnectionsStep } from '../../components/setup/ConnectionsStep.tsx';
import { CostStep } from '../../components/setup/CostStep.tsx';
import { KeywordsStep } from '../../components/setup/KeywordsStep.tsx';
import { ProductStep } from '../../components/setup/ProductStep.tsx';
import { ReadyStep } from '../../components/setup/ReadyStep.tsx';
import { RoutesStep } from '../../components/setup/RoutesStep.tsx';
import { RegionStep } from '../../components/setup/RegionStep.tsx';
import { SetupFrame } from '../../components/setup/SetupFrame.tsx';
import { requireSession } from '../../lib/auth/requireSession.ts';
import { connectionsData } from '../../lib/connections/connectionsData.ts';
import { costData } from '../../lib/cost/costData.ts';
import { routesData } from '../../lib/routes/routesData.ts';
import { QUIET_DAY_NAMES } from '../../lib/constants.ts';
import { setupParamsSchema } from '../../lib/schemas.ts';
import { serverConfig } from '../../lib/server/serverConfig.ts';
import { serverPacks } from '../../lib/server/serverPacks.ts';
import { firstDraftId } from '../../lib/setup/firstDraftId.ts';
import { keywordChoices } from '../../lib/setup/keywordChoices.ts';
import { setupDraft } from '../../lib/setup/setupDraft.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';

export const metadata: Metadata = { title: 'Setup' };

export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSession();
  const { step, project, from } = setupParamsSchema.parse(await searchParams);
  if (project === undefined) {
    const draftId = await firstDraftId();
    if (draftId !== null) redirect(setupUrl(draftId, step));
    if (step !== 'product') redirect(setupUrl(null, 'product'));
    return (
      <SetupFrame step="product" draftId={null}>
        <ProductStep draft={null} />
      </SetupFrame>
    );
  }
  const draft = await setupDraft(project);
  if (draft === null) notFound();
  const packs = await serverPacks();
  const connections =
    step === 'connections' ? await connectionsData(draft.id) : null;
  const config = serverConfig();
  return (
    <SetupFrame step={step} draftId={draft.id}>
      {step === 'product' ? <ProductStep draft={draft} /> : null}
      {step === 'keywords' ? (
        <KeywordsStep
          draftId={draft.id}
          initial={await keywordChoices(draft.id)}
          groups={KEYWORD_GROUPS}
          termRules={{
            termPattern: KEYWORD_TERM_PATTERN.source,
            handlePattern: `^@${X_HANDLE_PATTERN}$`,
            maxLength: KEYWORD_TERM_MAX_LENGTH,
          }}
        />
      ) : null}
      {step === 'region' ? (
        <RegionStep
          draftId={draft.id}
          packs={packs.map(({ id, name, description }) => ({
            id,
            name,
            description,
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
      {step === 'cost' ? (
        <CostStep draftId={draft.id} data={await costData(draft.id)} />
      ) : null}
      {step === 'routes' ? (
        <RoutesStep draftId={draft.id} data={await routesData(draft)} />
      ) : null}
      {step === 'ready' ? (
        <ReadyStep
          draft={draft}
          packNames={packs
            .filter((pack) => draft.packs.includes(pack.id))
            .map((pack) => pack.name)}
          cost={await costData(draft.id)}
          routes={(await routesData(draft)).routes}
          briefSchedule={`${config.BRIEF_TIME} · ${config.BRIEF_TIMEZONE} · ${QUIET_DAY_NAMES[config.BRIEF_QUIET_DAY]}`}
        />
      ) : null}
    </SetupFrame>
  );
}
