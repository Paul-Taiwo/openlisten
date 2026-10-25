'use client';

import { ADMIN_PASSWORD_HELP, ADMIN_PROBLEMS } from '../../lib/constants.ts';
import type { AdminOutcome } from '../../lib/types.ts';
import { SettingsSaveRow } from '../settings/SettingsSaveRow.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { Button } from '../ui/button.tsx';
import { ImpactNotice } from './ImpactNotice.tsx';

export function AdminSaveRow({
  id,
  password,
  onPassword,
  outcome,
  pending,
  onConfirm,
  onCancel,
  keys = false,
}: {
  id: string;
  password: string;
  onPassword: (password: string) => void;
  outcome: AdminOutcome | null;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  keys?: boolean;
}) {
  const message =
    outcome === null || outcome.status === 'confirm'
      ? null
      : outcome.status === 'ok'
        ? 'Saved.'
        : ADMIN_PROBLEMS[outcome.status];
  return (
    <>
      {outcome?.status === 'confirm' ? (
        <ImpactNotice impact={outcome.impact}>
          <Button
            type="button"
            disabled={pending}
            onClick={onConfirm}
            className="h-8 max-sm:h-11"
          >
            Save anyway
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            className="h-8 max-sm:h-11"
          >
            Cancel
          </Button>
        </ImpactNotice>
      ) : null}
      <div className="mt-6 sm:max-w-sm">
        <SetupField
          id={`${id}-password`}
          label="Your password"
          help={ADMIN_PASSWORD_HELP}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => {
            onPassword(event.target.value);
          }}
        />
      </div>
      <SettingsSaveRow
        pending={pending}
        message={message}
        failed={outcome !== null && outcome.status !== 'ok'}
        keys={keys}
      />
    </>
  );
}
