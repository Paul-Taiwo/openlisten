import 'server-only';

import { requireOperator } from './requireOperator.ts';

export async function requireSession(): Promise<void> {
  await requireOperator();
}
