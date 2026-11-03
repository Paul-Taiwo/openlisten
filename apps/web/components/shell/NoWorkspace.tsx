import Link from 'next/link';

import { requireActor } from '../../lib/auth/requireActor.ts';
import { ACCOUNT_PATH } from '../../lib/constants.ts';
import { shellData } from '../../lib/shell/shellData.ts';
import { Button } from '../ui/button.tsx';
import { EmptyState } from '../EmptyState.tsx';
import { AppShell } from './AppShell.tsx';

export async function NoWorkspace({ title }: { title: string }) {
  const actor = await requireActor();
  const shell = await shellData(
    {
      actor: { userId: actor.userId, superAdmin: actor.superAdmin },
      workspace: null,
      workspaces: [],
      resumed: false,
    },
    null,
    new Date(),
  );
  return (
    <AppShell shell={shell} title={title}>
      <div className="w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8">
        <EmptyState
          title="You’re not in a workspace"
          body="Your account has no workspace yet. Ask your super admin to add you."
          action={
            <Button asChild className="h-9 max-sm:h-11">
              <Link href={ACCOUNT_PATH}>Open your account</Link>
            </Button>
          }
        />
      </div>
    </AppShell>
  );
}
