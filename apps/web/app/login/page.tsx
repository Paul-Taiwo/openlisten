import type { Metadata } from 'next';

import { SignInFrame } from '../../components/accounts/SignInFrame.tsx';
import { LoginForm } from './LoginForm.tsx';

import { accountFormRules } from '../../lib/accounts/accountFormRules.ts';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  return (
    <SignInFrame>
      <LoginForm rules={accountFormRules()} />
    </SignInFrame>
  );
}
