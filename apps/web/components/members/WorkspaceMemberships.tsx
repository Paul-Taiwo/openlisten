'use client';

import { useRef, useState } from 'react';
import type { MemberWorkspace } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { MembershipDialog } from './MembershipDialog.tsx';

export function WorkspaceMemberships({
  invitationDays,
  workspaces,
}: {
  invitationDays: number;
  workspaces: MemberWorkspace[];
}) {
  const [selected, setSelected] = useState<MemberWorkspace | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  return (
    <section className="mt-8 border-t pt-5 pb-8">
      <h2 className="settings-heading">Workspace memberships</h2>
      <p className="mb-4 text-muted-foreground">
        Your account and other workspace memberships stay intact when you leave.
      </p>
      {workspaces.length === 0 ? (
        <p className="text-muted-foreground">You’re not in a workspace.</p>
      ) : (
        <ul>
          {workspaces.map((workspace) => (
            <li className="member-list-row" key={workspace.id}>
              <span className="grow">
                {workspace.name} ·{' '}
                <span className="capitalize">{workspace.role}</span>
              </span>
              <Button
                variant="outline"
                className="account-action text-danger"
                onClick={(event) => {
                  trigger.current = event.currentTarget;
                  setSelected(workspace);
                }}
              >
                Leave {workspace.name}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {selected === null ? null : (
        <MembershipDialog
          invitationDays={invitationDays}
          target={{ kind: 'leave' }}
          workspaceId={selected.id}
          workspaceName={selected.name}
          trigger={trigger}
          onClose={() => {
            setSelected(null);
          }}
        />
      )}
    </section>
  );
}
