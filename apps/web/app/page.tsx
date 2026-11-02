import { effectiveConfig, roleAllows } from '@openlisten/core';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '../components/ui/button.tsx';
import { Feed } from '../components/feed/Feed.tsx';
import { SpikeBanner } from '../components/feed/SpikeBanner.tsx';
import { AppShell } from '../components/shell/AppShell.tsx';
import { NoWorkspace } from '../components/shell/NoWorkspace.tsx';
import { SampleDataButton } from '../components/samples/SampleDataButton.tsx';
import { getFeedMentions } from '../lib/feed/queries/getFeedMentions.ts';
import { getOpenSpike } from '../lib/feed/queries/getOpenSpike.ts';
import { filterOptions } from '../lib/feed/filterOptions.ts';
import { getLabelOptions } from '../lib/feed/queries/getLabelOptions.ts';
import { pageProject } from '../lib/projects/pageProject.ts';
import {
  NO_PROJECT_MEMBER,
  SAMPLE_COPY,
  SETUP_PATH,
} from '../lib/constants.ts';
import { feedParamsSchema, projectParamSchema } from '../lib/schemas.ts';
import { serverDb } from '../lib/server/serverDb.ts';
import { shellData } from '../lib/shell/shellData.ts';

export const metadata: Metadata = {
  title: { absolute: 'Mentions · Openlisten' },
};

export default async function MentionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const now = new Date();
  const query = await searchParams;
  const page = await pageProject(
    'read',
    projectParamSchema.parse(query).project,
  );
  if (page === null) return <NoWorkspace title="Mentions" />;
  const effective = await effectiveConfig(
    serverDb(),
    process.env,
    page.scope.context.workspaceId,
  );
  const defaultMin =
    effective.status === 'ok' ? effective.config.BRIEF_MIN_RELEVANCE : 0;
  const params = feedParamsSchema.parse({ min: defaultMin, ...query });
  const { choice } = page;
  const shell = await shellData(page.scope, choice, now);
  const { current } = choice;
  if (current === null) {
    return (
      <AppShell shell={shell} title="Mentions">
        <div className="px-6 py-10 text-muted-foreground">
          <h1 className="mb-3 text-xl font-semibold text-ink">
            No project yet
          </h1>
          {roleAllows(page.scope.context.role, 'manage-project') ? (
            <>
              <p>Set up a project to start listening.</p>
              <div className="flex flex-wrap gap-3">
                <Button asChild className="mt-5 h-9 max-sm:h-11">
                  <Link href={SETUP_PATH}>Start setup</Link>
                </Button>
                <SampleDataButton
                  workspaceId={page.scope.context.workspaceId}
                />
              </div>
              <p className="mt-3 text-sm">{SAMPLE_COPY.lead}</p>
            </>
          ) : (
            <p>{NO_PROJECT_MEMBER}</p>
          )}
        </div>
      </AppShell>
    );
  }
  const [result, labels, spike] = await Promise.all([
    getFeedMentions(current.id, params, now),
    getLabelOptions(current.packs),
    getOpenSpike(current.id, now),
  ]);
  return (
    <AppShell shell={shell} title="Mentions">
      {spike === null ? null : <SpikeBanner key={spike.id} spike={spike} />}
      <Feed
        listKey={JSON.stringify([current.id, params])}
        projectId={current.id}
        initial={result.mentions}
        focusId={result.focusId}
        missingMention={result.missingMention}
        params={params}
        labelOptions={labels}
        filterOptions={filterOptions(labels, defaultMin)}
        since={now.toISOString()}
      />
    </AppShell>
  );
}
