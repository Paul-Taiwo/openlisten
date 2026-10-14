import { cn } from 'cn';

import {
  SETUP_FORM_ID,
  SETUP_STEP_IDS,
  SETUP_STEP_NAMES,
} from '../../lib/constants.ts';
import type { SetupStep } from '../../lib/types.ts';

export function StepNav({
  step,
  draftId,
}: {
  step: SetupStep;
  draftId: string | null;
}) {
  return (
    <nav aria-label="Setup steps">
      <ol className="flex flex-col gap-1 rounded-lg bg-sidebar p-3 max-lg:flex-row max-lg:overflow-x-auto max-lg:bg-fill max-lg:p-3 max-sm:p-1">
        {SETUP_STEP_IDS.map((id, index) => {
          const label = `${String(index + 1)}. ${SETUP_STEP_NAMES[id]}`;
          const className = cn(
            'flex h-9 w-full items-center rounded-md px-3 text-xs font-medium whitespace-nowrap max-lg:h-11',
            id === step ? 'bg-nav-current text-ink' : 'text-muted-foreground',
          );
          return (
            <li key={id} className="max-sm:flex-1">
              {draftId === null && id !== step ? (
                <span aria-disabled="true" className={className}>
                  {label}
                </span>
              ) : (
                <button
                  type="submit"
                  form={SETUP_FORM_ID}
                  name="step"
                  value={id}
                  formNoValidate
                  aria-current={id === step ? 'step' : undefined}
                  className={cn(className, id !== step && 'hover:bg-accent')}
                >
                  {label}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
