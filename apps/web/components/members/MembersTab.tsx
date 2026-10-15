'use client';

import {
  TEAM_ACCESS_DISABLED,
  INVITE_REPLACEMENT,
} from '../../lib/constants.ts';
import { formatDate } from '../../lib/format/formatDate.ts';
import type { MembersData } from '@openlisten/core';
import { useRef, useState } from 'react';

import type { MembershipTarget, MembershipOutcome } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { MembershipDialog } from './MembershipDialog.tsx';

export function MembersTab({
  invitationDays,
  data,
  workspaceId,
  workspaceName,
  userId,
}: {
  invitationDays: number;
  data: MembersData;
  workspaceId: string;
  workspaceName: string;
  userId: string;
}) {
  const [target, setTarget] = useState<MembershipTarget | null>(null);
  const [invite, setInvite] = useState<Extract<
    MembershipOutcome,
    { status: 'invited' }
  > | null>(null);
  const [copy, setCopy] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const open = (next: MembershipTarget, button: HTMLButtonElement) => {
    trigger.current = button;
    setTarget(next);
  };
  return (
    <section>
      <p className="settings-lead">
        Manage who can use {workspaceName}. Only owners can change membership.
      </p>
      {!data.enabled ? (
        <p className="scope-note">{TEAM_ACCESS_DISABLED}</p>
      ) : null}
      <div className="mb-2 mt-8 flex items-center justify-between gap-4">
        <h2 className="settings-heading">People</h2>
        <Button
          disabled={!data.enabled}
          onClick={(event) => {
            open({ kind: 'invite' }, event.currentTarget);
          }}
          className="account-action"
        >
          Invite member
        </Button>
      </div>
      <ul>
        {[...data.people]
          .sort(
            (a, b) => Number(b.userId === userId) - Number(a.userId === userId),
          )
          .map((person) => (
            <li key={person.userId} className="member-list-row">
              <div className="min-w-0 grow">
                <b className="block break-all font-semibold">
                  {person.email}
                  {person.userId === userId ? ' (you)' : ''}
                </b>
                <span className="text-xs capitalize text-muted-foreground">
                  {person.role}
                </span>
              </div>
              {person.userId === userId ? null : (
                <div className="member-row-actions">
                  {person.role === 'owner' ? null : (
                    <Button
                      variant="outline"
                      className="account-action"
                      onClick={(event) => {
                        open({ kind: 'role', ...person }, event.currentTarget);
                      }}
                    >
                      Change role
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    className="account-action"
                    onClick={(event) => {
                      open(
                        { kind: 'transfer', ...person },
                        event.currentTarget,
                      );
                    }}
                  >
                    Transfer ownership
                  </Button>
                  <Button
                    variant="outline"
                    className="account-action text-danger"
                    onClick={(event) => {
                      open({ kind: 'remove', ...person }, event.currentTarget);
                    }}
                  >
                    Remove
                  </Button>
                </div>
              )}
            </li>
          ))}
      </ul>
      <h2 className="settings-heading mt-8">Pending invitations</h2>
      {data.pending.length === 0 ? (
        <p className="text-muted-foreground">No pending invitations.</p>
      ) : (
        <ul>
          {data.pending.map((item) => (
            <li key={item.id} className="member-list-row">
              <div className="min-w-0 grow">
                <b className="block break-all font-semibold">{item.email}</b>
                <p className="text-xs text-muted-foreground">
                  <span className="capitalize">{item.role}</span> · Pending ·
                  Expires{' '}
                  {formatDate(new Date(item.expiresAt), 'UTC', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}
                </p>
              </div>
              <Button
                variant="outline"
                className="account-action"
                onClick={(event) => {
                  open(
                    {
                      kind: 'revoke',
                      invitationId: item.id,
                      email: item.email,
                    },
                    event.currentTarget,
                  );
                }}
              >
                Revoke invite
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="field-help">
        Invite links are shown once. {INVITE_REPLACEMENT}
      </p>
      {invite === null ? null : (
        <section
          className="mt-5 rounded-md bg-fill p-4"
          aria-label="New invite link"
        >
          <h2 className="settings-heading">Invite link ready</h2>
          <p>No email was sent. Share this link with the person you invited.</p>
          <p className="field-help">Shown once. {INVITE_REPLACEMENT}</p>
          <code className="my-4 block break-all text-xs">{invite.url}</code>
          <div className="flex gap-3">
            <Button
              variant="outline"
              onClick={() => {
                void (async () => {
                  try {
                    await navigator.clipboard.writeText(invite.url);
                    setCopy('Link copied.');
                  } catch {
                    setCopy('Couldn’t copy. Select the link and copy it.');
                  }
                })();
              }}
            >
              Copy link
            </Button>
            <Button
              onClick={() => {
                setInvite(null);
                setCopy(null);
              }}
            >
              Done
            </Button>
          </div>
          <p role="status" className="field-help">
            {copy}
          </p>
        </section>
      )}
      <MembershipDialog
        invitationDays={invitationDays}
        target={target}
        workspaceId={workspaceId}
        workspaceName={workspaceName}
        trigger={trigger}
        onClose={() => {
          setTarget(null);
        }}
        onInvited={setInvite}
      />
    </section>
  );
}
