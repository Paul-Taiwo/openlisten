import type { ReactNode } from 'react';

import { SignInFrame } from './SignInFrame.tsx';

export function AuthFrame({ children }: { children: ReactNode }) {
  return <SignInFrame>{children}</SignInFrame>;
}
