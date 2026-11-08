import { INVITATION_TTL_DAYS } from '@openlisten/core';
import type { Metadata } from 'next';

import { PageHeading } from '../../components/PageHeading.tsx';
import { AppShell } from '../../components/shell/AppShell.tsx';
import { accountPageData } from '../../lib/accounts/accountPageData.ts';
import { requireActor } from '../../lib/auth/requireActor.ts';
import { AccountPasswordForm } from './AccountPasswordForm.tsx';
import { SignOutEverywhereForm } from './SignOutEverywhereForm.tsx';

import { WorkspaceMemberships } from '../../components/members/WorkspaceMemberships.tsx';
import { accountFormRules } from '../../lib/accounts/accountFormRules.ts';
import { Button } from '../../components/ui/button.tsx';
import { ACCOUNT_EXPORT_PATH, DELETE_COPY } from '../../lib/constants.ts';
import { DeleteDialog } from '../../components/accounts/DeleteDialog.tsx';

export const metadata: Metadata = { title: 'Account' };

export default async function AccountPage() {
  const actor = await requireActor();
  const data = await accountPageData(actor, new Date());
  return (
    <AppShell shell={data.shell} title="Account">
      <section className="w-full max-w-(--reading-width) p-6 max-sm:px-4 wide:p-8">
        <PageHeading
          title="Account"
          description="Manage your password and signed-in browsers."
        />
        <dl className="my-5 border-y py-5">
          <dt className="mb-1 text-xs text-muted-foreground">Signed in as</dt>
          <dd className="wrap-anywhere">{data.email}</dd>
        </dl>
        <WorkspaceMemberships
          invitationDays={INVITATION_TTL_DAYS}
          key={data.shell.identity.workspaces.map((item) => item.id).join(':')}
          workspaces={data.shell.identity.workspaces}
        />
        <AccountPasswordForm rules={accountFormRules()} />
        <section className="mt-8 border-t pt-5">
          <h2 className="settings-heading">Signed-in browsers</h2>
          <p className="mb-4 text-muted-foreground">
            Sign out of every browser, including this one. Your MCP tokens stop
            working too.
          </p>
          <SignOutEverywhereForm />
        </section>
        <section className="mt-8 border-t pt-5">
          <h2 className="settings-heading">Your data</h2>
          <p className="mb-4 text-muted-foreground">
            Download your account and the workspaces you own as one JSON file.
            Keys and passwords are left out.
          </p>
          <Button asChild variant="outline">
            <a href={ACCOUNT_EXPORT_PATH} download>
              Download my data
            </a>
          </Button>
        </section>
        <section className="mt-8 border-t pt-5">
          <h2 className="settings-heading">{DELETE_COPY.account.title}</h2>
          <p className="mb-4 text-muted-foreground">
            {DELETE_COPY.account.body}
          </p>
          <DeleteDialog target={{ kind: 'account' }} />
        </section>
      </section>
    </AppShell>
  );
}
