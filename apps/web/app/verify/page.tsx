import type { Metadata } from 'next';

import { AuthFrame } from '../../components/accounts/AuthFrame.tsx';
import { accountFormRules } from '../../lib/accounts/accountFormRules.ts';
import { VerifyEmail } from './VerifyEmail.tsx';

export const metadata: Metadata = {
  title: 'Confirm your email',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default function VerifyPage() {
  return (
    <AuthFrame>
      <VerifyEmail rules={accountFormRules()} />
    </AuthFrame>
  );
}
