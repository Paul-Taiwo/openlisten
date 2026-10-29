'use client';

import { useState } from 'react';

import { ACCOUNTS_COPY, CHECKBOX_CLASS } from '../../lib/constants.ts';
import type { SuperAdminAccessProps } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';

export function SuperAdminAccess({
  account,
  pending,
  onChange,
}: SuperAdminAccessProps) {
  const [acknowledged, setAcknowledged] = useState(false);
  const copy = ACCOUNTS_COPY.access;
  if (!account.superAdmin)
    return (
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => {
            onChange(true, false);
          }}
        >
          {copy.grant}
        </Button>
        <p className="mt-2 text-xs text-muted-foreground">
          {account.earlyAccess ? copy.grantHelpEarly : copy.grantHelp}
        </p>
      </div>
    );
  if (account.demotion !== 'ok')
    return (
      <p className="text-muted-foreground">
        {account.demotion === 'last'
          ? copy.last
          : account.self
            ? copy.soleOwnerSelf
            : copy.soleOwner}
      </p>
    );
  const confirm = account.self
    ? account.earlyAccess
      ? copy.confirmSelfEarly
      : copy.confirmSelf
    : account.earlyAccess
      ? copy.confirmEarly
      : copy.confirm;
  return (
    <div className="grid gap-3">
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={(event) => {
            setAcknowledged(event.target.checked);
          }}
          className={`${CHECKBOX_CLASS} mt-1`}
        />
        {confirm}
      </label>
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={pending || !acknowledged}
          onClick={() => {
            onChange(false, acknowledged);
          }}
        >
          {copy.revoke}
        </Button>
      </div>
    </div>
  );
}
