'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { SETUP_FORM_ID } from '../../lib/constants.ts';
import { saveRegionAction } from '../../lib/setup/saveRegionAction.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import type { PackOption } from '../../lib/types.ts';
import { RegionPicker } from './RegionPicker.tsx';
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
  const [selected, setSelected] = useState(chosen);
  const [unsaved, setUnsaved] = useState(false);
  const [pending, startTransition] = useTransition();
  return (
    <form
      id={SETUP_FORM_ID}
      onSubmit={(event) => {
        event.preventDefault();
        const target = submitTarget(event, 'connections');
        startTransition(async () => {
          const result = await saveRegionAction(draftId, selected).catch(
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
        <RegionPicker
          packs={packs}
          selected={selected}
          onChange={setSelected}
        />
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
