import type { Capability } from '@openlisten/core';

import { ownerContext } from './ownerContext.ts';

export function actionScope(capabilities: Capability[]) {
  return Promise.resolve({ ...ownerContext, capabilities });
}
