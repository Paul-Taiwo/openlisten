import type { Metadata } from 'next';

import { AuthFrame } from '../../components/accounts/AuthFrame.tsx';
import { BootstrapForm } from './BootstrapForm.tsx';

import { accountFormRules } from '../../lib/accounts/accountFormRules.ts';

export const metadata: Metadata = { title: 'Set up your account' };

export default function BootstrapPage() {
  return (
    <AuthFrame>
      <BootstrapForm rules={accountFormRules()} />
    </AuthFrame>
  );
}
