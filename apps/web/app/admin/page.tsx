import { INVITATION_TTL_DAYS } from '@openlisten/core';
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '../../components/EmptyState.tsx';
import { AccountsTable } from '../../components/admin/AccountsTable.tsx';
import { AdminBar } from '../../components/admin/AdminBar.tsx';
import { AdminNav } from '../../components/admin/AdminNav.tsx';
import { AdminValuesForm } from '../../components/admin/AdminValuesForm.tsx';
import { LimitsForm } from '../../components/admin/LimitsForm.tsx';
import { PlansForm } from '../../components/admin/PlansForm.tsx';
import { NetworkExceptions } from '../../components/admin/NetworkExceptions.tsx';
import { OAuthApplicationCard } from '../../components/admin/OAuthApplicationCard.tsx';
import { PacksForm } from '../../components/admin/PacksForm.tsx';
import { SystemEmailForm } from '../../components/admin/SystemEmailForm.tsx';
import { WorkspacesTable } from '../../components/admin/WorkspacesTable.tsx';
import { accountPageData } from '../../lib/accounts/accountPageData.ts';
import { requireActor } from '../../lib/auth/requireActor.ts';
import {
  ADMIN_FORBIDDEN_BODY,
  ADMIN_FORBIDDEN_TITLE,
  ADMIN_SECTION_LEADS,
  ADMIN_SECTION_NAMES,
  SETTINGS_PATH,
  SETTINGS_UNREADABLE,
} from '../../lib/constants.ts';
import { getAdminAccounts } from '../../lib/admin/queries/getAdminAccounts.ts';
import { adminData } from '../../lib/admin/adminData.ts';
import { adminParamsSchema } from '../../lib/schemas.ts';
import { roleLine } from '../../lib/shell/roleLine.ts';

export const metadata: Metadata = { title: 'Admin' };

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requireActor();
  const { shell } = await accountPageData(actor, new Date());
  const bar = (
    <AdminBar identity={shell.identity} role={roleLine(shell.identity)} />
  );
  if (!actor.superAdmin)
    return (
      <div className="min-h-dvh">
        {bar}
        <main id="content" className="p-6 max-sm:px-4 wide:p-8">
          <EmptyState
            title={ADMIN_FORBIDDEN_TITLE}
            body={ADMIN_FORBIDDEN_BODY}
            action={
              <Link href={SETTINGS_PATH} className="font-medium text-brand">
                Back to settings
              </Link>
            }
          />
        </main>
      </div>
    );
  const { section, q, account } = adminParamsSchema.parse(await searchParams);
  const data =
    section === 'accounts'
      ? {
          section,
          accounts: await getAdminAccounts(q, account, actor.userId),
        }
      : await adminData(section);
  return (
    <div className="min-h-dvh">
      {bar}
      <main
        id="content"
        className="mx-auto w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8"
      >
        <div className="grid gap-[18px] wide:grid-cols-[220px_minmax(0,1fr)] wide:gap-10">
          <AdminNav current={section} />
          <div className="max-w-[760px] min-w-0">
            <div className="mb-[22px]">
              <p className="text-xs font-semibold text-muted-foreground">
                Admin
              </p>
              <h1 className="mt-1 text-2xl font-semibold">
                {ADMIN_SECTION_NAMES[section]}
              </h1>
              <p className="settings-lead mt-2">
                {ADMIN_SECTION_LEADS[section]}
              </p>
            </div>
            {data === 'unreadable' ? (
              <p role="status" className="rounded-md bg-fill p-4">
                {SETTINGS_UNREADABLE}
              </p>
            ) : data.section === 'accounts' ? (
              <AccountsTable data={data.accounts} />
            ) : data.section === 'workspaces' ? (
              <WorkspacesTable
                rows={data.rows}
                invitationDays={INVITATION_TTL_DAYS}
              />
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
            ) : data.section === 'plans' ? (
              <PlansForm
                key={data.revision}
                revision={data.revision}
                fields={data.fields}
                signupOpen={data.signupOpen}
                maxWorkspaces={data.maxWorkspaces}
                emailReady={data.emailReady}
                freeCount={data.freeCount}
              />
            ) : data.section === 'limits' ? (
              <LimitsForm
                key={data.revision}
                revision={data.revision}
                fields={data.fields}
                jevModels={data.jevModels}
              />
            ) : (
              <AdminValuesForm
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
