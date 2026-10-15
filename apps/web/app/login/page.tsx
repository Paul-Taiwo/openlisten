import type { Metadata } from 'next';

import { AuthFrame } from '../../components/accounts/AuthFrame.tsx';
import { LoginForm } from './LoginForm.tsx';

import { accountFormRules } from '../../lib/accounts/accountFormRules.ts';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  return (
    <AuthFrame>
      <LoginForm rules={accountFormRules()} />
    </AuthFrame>
  );
}
