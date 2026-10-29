import type { Metadata } from 'next';

import { AuthFrame } from '../../components/accounts/AuthFrame.tsx';
import { accountFormRules } from '../../lib/accounts/accountFormRules.ts';
import { RecoverForm } from './RecoverForm.tsx';

export const metadata: Metadata = {
  title: 'Recover super admin access',
  referrer: 'no-referrer',
};

export default function RecoverPage() {
  return (
    <AuthFrame>
      <RecoverForm rules={accountFormRules()} />
    </AuthFrame>
  );
}
