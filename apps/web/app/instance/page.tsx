import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '../../components/EmptyState.tsx';
import { InstanceBar } from '../../components/instance/InstanceBar.tsx';
import { InstanceNav } from '../../components/instance/InstanceNav.tsx';
import { InstanceValuesForm } from '../../components/instance/InstanceValuesForm.tsx';
import { LimitsForm } from '../../components/instance/LimitsForm.tsx';
import { NetworkExceptions } from '../../components/instance/NetworkExceptions.tsx';
import { OAuthApplicationCard } from '../../components/instance/OAuthApplicationCard.tsx';
import { PacksForm } from '../../components/instance/PacksForm.tsx';
import { SystemEmailForm } from '../../components/instance/SystemEmailForm.tsx';
import { WorkspacesTable } from '../../components/instance/WorkspacesTable.tsx';
import { accountPageData } from '../../lib/accounts/accountPageData.ts';
import { requireActor } from '../../lib/auth/requireActor.ts';
import {
  INSTANCE_FORBIDDEN_BODY,
  INSTANCE_FORBIDDEN_TITLE,
  INSTANCE_SECTION_LEADS,
  INSTANCE_SECTION_NAMES,
  SETTINGS_PATH,
  SETTINGS_UNREADABLE,
  SETTINGS_UPGRADE_OPERATOR,
} from '../../lib/constants.ts';
import { instanceData } from '../../lib/instance/instanceData.ts';
import { instanceParamsSchema } from '../../lib/schemas.ts';
import { roleLine } from '../../lib/shell/roleLine.ts';

export const metadata: Metadata = { title: 'Instance' };

export default async function InstancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requireActor();
  const { shell } = await accountPageData(actor, new Date());
  const bar = (
    <InstanceBar identity={shell.identity} role={roleLine(shell.identity)} />
  );
  if (!actor.operator)
    return (
      <div className="min-h-dvh">
        {bar}
        <main id="content" className="p-6 max-sm:px-4 wide:p-8">
          <EmptyState
            title={INSTANCE_FORBIDDEN_TITLE}
            body={INSTANCE_FORBIDDEN_BODY}
            action={
              <Link href={SETTINGS_PATH} className="font-medium text-brand">
                Back to settings
              </Link>
            }
          />
        </main>
      </div>
    );
  const { section } = instanceParamsSchema.parse(await searchParams);
  const data = await instanceData(section);
  return (
    <div className="min-h-dvh">
      {bar}
      <main
        id="content"
        className="mx-auto w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8"
      >
        <div className="grid gap-[18px] wide:grid-cols-[220px_minmax(0,1fr)] wide:gap-10">
          <InstanceNav current={section} />
          <div className="max-w-[760px] min-w-0">
            <div className="mb-[22px]">
              <p className="text-xs font-semibold text-muted-foreground">
                Instance
              </p>
              <h1 className="mt-1 text-2xl font-semibold">
                {INSTANCE_SECTION_NAMES[section]}
              </h1>
              <p className="settings-lead mt-2">
                {INSTANCE_SECTION_LEADS[section]}
              </p>
            </div>
            {data === 'import-required' || data === 'unreadable' ? (
              <p role="status" className="rounded-md bg-fill p-4">
                {data === 'import-required'
                  ? SETTINGS_UPGRADE_OPERATOR
                  : SETTINGS_UNREADABLE}
              </p>
            ) : data.section === 'workspaces' ? (
              <WorkspacesTable rows={data.rows} />
            ) : data.section === 'system-email' ? (
              <SystemEmailForm
                key={data.revision}
                revision={data.revision}
                email={data.email}
              />
            ) : data.section === 'connected-apps' ? (
              <div className="grid gap-8">
                {data.apps.map((app) => (
                  <OAuthApplicationCard
                    key={`${app.provider}:${String(app.revision)}:${String(app.applicationId)}`}
                    app={app}
                  />
                ))}
              </div>
            ) : data.section === 'network' ? (
              <NetworkExceptions data={data} />
            ) : data.section === 'packs' ? (
              <PacksForm
                key={data.revision}
                revision={data.revision}
                packs={data.packs}
              />
            ) : data.section === 'limits' ? (
              <LimitsForm
                key={data.revision}
                revision={data.revision}
                fields={data.fields}
                jevModels={data.jevModels}
              />
            ) : (
              <InstanceValuesForm
                key={`${data.section}:${String(data.revision)}`}
                section={data.section}
                revision={data.revision}
                groups={data.groups}
              />
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
