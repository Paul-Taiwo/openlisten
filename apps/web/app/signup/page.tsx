import type { Metadata } from 'next';
import Link from 'next/link';

import { AuthFrame } from '../../components/accounts/AuthFrame.tsx';
import { accountFormRules } from '../../lib/accounts/accountFormRules.ts';
import { getSignupOpen } from '../../lib/accounts/queries/getSignupOpen.ts';
import { LOGIN_PATH, SIGNUP_FORM_COPY } from '../../lib/constants.ts';
import { SignupForm } from './SignupForm.tsx';

export const metadata: Metadata = { title: 'Create an account' };

export default async function SignupPage() {
  return (
    <AuthFrame>
      {(await getSignupOpen()) ? (
        <SignupForm rules={accountFormRules()} />
      ) : (
        <div>
          <h1 className="account-title">{SIGNUP_FORM_COPY.closedTitle}</h1>
          <p className="account-lead">{SIGNUP_FORM_COPY.closedBody}</p>
          <Link href={LOGIN_PATH} className="account-return">
            {SIGNUP_FORM_COPY.signInLink}
          </Link>
        </div>
      )}
    </AuthFrame>
  );
}
