'use client';

import { useEffect } from 'react';

import { ADMIN_PROBLEMS, ADMIN_SAVE_TOAST } from '../../lib/constants.ts';
import type { AdminOutcome } from '../../lib/types.ts';
import { SettingsSaveRow } from '../settings/SettingsSaveRow.tsx';
import { useToast } from '../toast/useToast.ts';
import { Button } from '../ui/button.tsx';
import { ImpactNotice } from './ImpactNotice.tsx';

export function AdminSaveRow({
  outcome,
  pending,
  onConfirm,
  onCancel,
  keys = false,
}: {
  outcome: AdminOutcome | null;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  keys?: boolean;
}) {
  const toast = useToast();

  useEffect(() => {
    if (
      outcome === null ||
      outcome.status === 'confirm' ||
      outcome.status === 'password'
    )
      return;
    toast(
      outcome.status === 'ok' ? 'Saved.' : ADMIN_PROBLEMS[outcome.status],
      outcome.status === 'ok' ? 'success' : 'error',
      { key: ADMIN_SAVE_TOAST },
    );
  }, [outcome, toast]);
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
      <SettingsSaveRow pending={pending} keys={keys} />
    </>
  );
}
