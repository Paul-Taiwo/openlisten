'use client';

import { cn } from 'cn';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { CHECKBOX_CLASS, SETUP_FORM_ID } from '../../lib/constants.ts';
import { saveRegionAction } from '../../lib/setup/saveRegionAction.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import type { PackOption } from '../../lib/types.ts';
import { SetupCard } from './SetupCard.tsx';
import { WizardFooter } from './WizardFooter.tsx';

export function RegionStep({
  draftId,
  packs,
  chosen,
}: {
  draftId: string;
  packs: PackOption[];
  chosen: string[];
}) {
  const router = useRouter();
  const [selected, setSelected] = useState(new Set(chosen));
  const [unsaved, setUnsaved] = useState(false);
  const [pending, startTransition] = useTransition();
  return (
    <form
      id={SETUP_FORM_ID}
      onSubmit={(event) => {
        event.preventDefault();
        const target = submitTarget(event, 'connections');
        startTransition(async () => {
          const result = await saveRegionAction(draftId, [...selected]).catch(
            () => ({ ok: false }),
          );
          if (!result.ok) {
            setUnsaved(true);
            return;
          }
          router.push(setupUrl(draftId, target));
        });
      }}
    >
      <SetupCard
        title="Add local context"
        lead="The core works everywhere. Region packs add local language, complaint labels and verified watchlists."
      >
        {packs.length === 0 ? (
          <p className="text-muted-foreground">
            No region packs are turned on. Add a pack code to REGION_PACKS in
            .env and restart.
          </p>
        ) : (
          packs.map((pack) => (
            <label
              key={pack.id}
              className="my-4 flex cursor-pointer items-start gap-4 rounded-md border p-6 max-sm:p-4"
            >
              <input
                type="checkbox"
                checked={selected.has(pack.id)}
                onChange={(event) => {
                  const next = new Set(selected);
                  if (event.target.checked) next.add(pack.id);
                  else next.delete(pack.id);
                  setSelected(next);
                }}
                className={cn('mt-0.5', CHECKBOX_CLASS)}
              />
              <span className="flex size-11 shrink-0 items-center justify-center rounded-md border font-medium text-brand uppercase">
                {pack.id}
              </span>
              <span className="grid gap-2">
                <span className="text-lg font-semibold">{pack.name}</span>
                <span className="text-xs text-muted-foreground">
                  {pack.description}
                </span>
                <span className="w-fit rounded-sm bg-fill px-2 py-1 text-xs leading-[1.4] font-medium text-brand">
                  Labels map to global parents
                </span>
              </span>
            </label>
          ))
        )}
        <p className="mb-5 max-w-[65ch] text-pretty text-muted-foreground">
          Leave the pack off for global labels only. No guessed locations or
          geographic filtering.
        </p>
        {unsaved ? (
          <p role="alert" className="mt-3 text-xs text-danger">
            Not saved. Try again.
          </p>
        ) : null}
      </SetupCard>
      <WizardFooter step="region" submitLabel="Continue" disabled={pending} />
    </form>
  );
}
