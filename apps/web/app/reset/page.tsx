import type { Metadata } from 'next';

import { AuthFrame } from '../../components/accounts/AuthFrame.tsx';
import { ResetForm } from './ResetForm.tsx';

import { accountFormRules } from '../../lib/accounts/accountFormRules.ts';

export const metadata: Metadata = {
  title: 'Choose a new password',
  referrer: 'no-referrer',
};

export default function ResetPage() {
  return (
    <AuthFrame>
      <ResetForm rules={accountFormRules()} />
    </AuthFrame>
  );
}
