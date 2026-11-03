import type { Metadata } from 'next';

import { SignInFrame } from '../../components/accounts/SignInFrame.tsx';
import { LoginForm } from './LoginForm.tsx';

import { accountFormRules } from '../../lib/accounts/accountFormRules.ts';
import { getSetupPending } from '../../lib/accounts/queries/getSetupPending.ts';
import { getSignupOpen } from '../../lib/accounts/queries/getSignupOpen.ts';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage() {
  return (
    <SignInFrame>
      <LoginForm
        rules={accountFormRules()}
        setupPending={await getSetupPending()}
        signupOpen={await getSignupOpen()}
      />
    </SignInFrame>
  );
}
