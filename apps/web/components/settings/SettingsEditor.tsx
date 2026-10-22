import Link from 'next/link';
import type { ReactNode, SubmitEvent } from 'react';

import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import { Icon } from '../Icon.tsx';
import { SetupCard } from '../setup/SetupCard.tsx';
import { Button } from '../ui/button.tsx';

export function SettingsEditor({
  projectId,
  title,
  lead,
  problem,
  pending,
  saveDisabled,
  onSubmit,
  children,
}: {
  projectId: string;
  title: string;
  lead: string;
  problem: string | null;
  pending: boolean;
  saveDisabled: boolean;
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  children: ReactNode;
}) {
  const back = settingsUrl(projectId, 'project');
  return (
    <form onSubmit={onSubmit} className="max-w-[820px]">
      <Link
        href={back}
        className="mb-4 flex h-8 w-fit items-center gap-2 font-medium max-sm:h-11"
      >
        <Icon name="arrow-left" className="size-4" />
        Settings
      </Link>
      <SetupCard title={title} lead={lead}>
        {children}
        {problem === null ? null : (
          <p role="alert" className="mt-3 text-xs text-danger">
            {problem}
          </p>
        )}
      </SetupCard>
      <div className="mt-6 mb-12 flex flex-wrap items-center justify-end gap-3">
        <Button asChild variant="ghost" className="h-8 max-sm:h-11">
          <Link href={back}>Cancel</Link>
        </Button>
        <Button
          type="submit"
          disabled={pending || saveDisabled}
          className="h-8 max-sm:h-11"
        >
          {pending ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}
