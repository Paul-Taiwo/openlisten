'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  ABANDON_ACKNOWLEDGE,
  ABANDON_COPY,
  ABANDON_NOTICE_PARAM,
  ABANDON_PROBLEMS,
  ABANDON_REASON,
  ABANDON_RECORD,
  CHECKBOX_CLASS,
} from '../../lib/constants.ts';
import { abandonDestinationAction } from '../../lib/routes/actions/abandonDestinationAction.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import { usePasswordConfirm } from '../../hooks/auth/usePasswordConfirm.ts';
import type {
  AbandonActionOutcome,
  AbandonReviewProps,
} from '../../lib/types.ts';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { SetupCard } from '../setup/SetupCard.tsx';
import { Button } from '../ui/button.tsx';

export function AbandonReview({ projectId, review }: AbandonReviewProps) {
  const router = useRouter();
  const [acknowledged, setAcknowledged] = useState(false);
  const confirm = usePasswordConfirm();
  const [problem, setProblem] = useState<Exclude<
    AbandonActionOutcome,
    'ok'
  > | null>(null);
  const [pending, startTransition] = useTransition();
  const edit = settingsUrl(projectId, 'route', review.routeId);
  return (
    <>
      <form
        className="max-w-[820px]"
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || !acknowledged) return;
          startTransition(() =>
            confirm.run({
              askFirst: false,
              reason: ABANDON_REASON,
              action: 'Disconnect anyway',
              attempt: async (password) => {
                const outcome = await abandonDestinationAction(
                  projectId,
                  review.routeId,
                  password,
                  acknowledged,
                ).catch((): AbandonActionOutcome => 'failed');
                if (outcome === 'password') return 'password';
                if (outcome === 'ok')
                  router.push(
                    `${settingsUrl(projectId, 'routes')}&removed=${ABANDON_NOTICE_PARAM[review.kind]}`,
                  );
                else setProblem(outcome);
                return 'done';
              },
            }),
          );
        }}
      >
        <SetupCard title="Disconnect anyway" lead={ABANDON_COPY[review.kind]}>
          <dl className="grid gap-2 rounded-md border p-4">
            <div className="grid gap-1 sm:grid-cols-[140px_minmax(0,1fr)]">
              <dt className="text-muted-foreground">Destination</dt>
              <dd className="break-words">
                {['Linear', review.account, review.target, review.name ?? '']
                  .filter((part) => part !== '')
                  .join(' · ')}
              </dd>
            </div>
            <div className="grid gap-1 sm:grid-cols-[140px_minmax(0,1fr)]">
              <dt className="text-muted-foreground">Project</dt>
              <dd className="break-words">{review.projectName}</dd>
            </div>
          </dl>
          <p className="field-help mt-4">{ABANDON_RECORD}</p>
          {review.reference === null ? null : (
            <details className="mt-3 text-xs text-muted-foreground">
              <summary className="cursor-pointer">Reference</summary>
              <p className="mt-2 font-mono break-all select-all">
                Request {review.reference.requestId}
                {review.reference.issueId === null
                  ? ''
                  : ` · Issue ${review.reference.issueId}`}
              </p>
            </details>
          )}
          <label className="mt-5 flex items-start gap-2">
            <input
              type="checkbox"
              checked={acknowledged}
              disabled={pending}
              onChange={(event) => {
                setAcknowledged(event.target.checked);
                setProblem(null);
              }}
              className={`${CHECKBOX_CLASS} mt-0.5`}
            />
            {ABANDON_ACKNOWLEDGE[review.kind]}
          </label>
          {problem === null ? null : (
            <p role="alert" className="mt-3 text-xs text-danger">
              {ABANDON_PROBLEMS[problem]}
            </p>
          )}
        </SetupCard>
        <div className="mt-6 mb-12 flex flex-wrap items-center justify-end gap-3">
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => {
              router.push(edit);
            }}
            className="h-8 max-sm:h-11"
          >
            Keep waiting
          </Button>
          <Button
            type="submit"
            variant="destructive"
            disabled={pending || !acknowledged}
            className="h-8 max-sm:h-11"
          >
            {pending ? 'Disconnecting…' : 'Disconnect anyway'}
          </Button>
        </div>
      </form>
      <PasswordConfirmDialog state={confirm.dialog} />
    </>
  );
}
