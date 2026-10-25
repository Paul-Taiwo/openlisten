import { liveAuthority } from '../../lib/auth/liveAuthority.ts';
import type { stepUpGate } from '../../lib/auth/stepUpGate.ts';

export function fakeStepUpGate(
  confirm: (password: string) => Promise<boolean>,
): typeof stepUpGate {
  return async (...args) => {
    const [context, password] = args;
    const proven = password !== null && (await confirm(password));
    const live = liveAuthority(context);
    return {
      proven,
      live,
      holds: async (db, capabilities) =>
        proven && (await live(db, capabilities)),
    };
  };
}
