import 'server-only';

import { confirmAdminPassword } from './confirmAdminPassword.ts';

export function passwordGate(password: string | null): () => Promise<boolean> {
  const approval = { checked: false, granted: false };
  return async () => {
    if (!approval.checked) {
      approval.checked = true;
      approval.granted =
        password !== null && (await confirmAdminPassword(password));
    }
    return approval.granted;
  };
}
