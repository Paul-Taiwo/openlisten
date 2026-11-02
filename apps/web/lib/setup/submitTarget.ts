import type { SubmitEvent } from 'react';

import { SETUP_STEP_IDS } from '../constants.ts';
import type { SetupStep } from '../types.ts';

export function submitTarget(
  event: SubmitEvent<HTMLFormElement>,
  fallback: SetupStep,
): SetupStep {
  const value = event.nativeEvent.submitter?.getAttribute('value');
  return SETUP_STEP_IDS.find((id) => id === value) ?? fallback;
}
