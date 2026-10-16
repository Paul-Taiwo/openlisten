import type { stepUpGate } from '../../lib/auth/stepUpGate.ts';

export function fakeStepUpGate(
  confirm: (password: string) => Promise<boolean>,
): typeof stepUpGate {
  return async (...args) => {
    const [, password] = args;
    const proven = password !== null && (await confirm(password));
    return { proven, holds: () => Promise.resolve(proven) };
  };
}
