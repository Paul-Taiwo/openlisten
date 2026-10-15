import Link from 'next/link';

import { HOME_PATH, SETUP_STEP_IDS } from '../../lib/constants.ts';
import type { SetupStep } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';

export function WizardFooter({
  step,
  submitLabel,
  disabled,
}: {
  step: SetupStep;
  submitLabel: string;
  disabled: boolean;
}) {
  const index = SETUP_STEP_IDS.indexOf(step);
  const previous = SETUP_STEP_IDS[index - 1];
  return (
    <div className="mt-12 mb-12 flex items-center justify-between gap-3 pl-3.5 max-sm:mt-6 max-sm:pl-0">
      {previous === undefined ? (
        <Link
          href={HOME_PATH}
          className="flex h-8 items-center gap-2 font-medium max-sm:h-11"
        >
          Exit setup
        </Link>
      ) : (
        <button
          type="submit"
          name="step"
          value={previous}
          formNoValidate
          disabled={disabled}
          className="flex h-8 items-center gap-2 font-medium max-sm:h-11"
        >
          <Icon name="arrow-left" className="size-4" />
          Back
        </button>
      )}
      <span className="text-xs text-muted-foreground max-sm:hidden">
        {String(index + 1)} of {String(SETUP_STEP_IDS.length)} · choices saved
        as a draft
      </span>
      <Button type="submit" disabled={disabled} className="h-8 max-sm:h-11">
        {submitLabel}
      </Button>
    </div>
  );
}
