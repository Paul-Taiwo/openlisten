import type { Metadata } from 'next';

import { AuthFrame } from '../../components/accounts/AuthFrame.tsx';
import { accountFormRules } from '../../lib/accounts/accountFormRules.ts';
import { getResetByEmail } from '../../lib/accounts/queries/getResetByEmail.ts';
import { ForgotForm } from './ForgotForm.tsx';

export const metadata: Metadata = {
  title: 'Reset your password',
  referrer: 'no-referrer',
};

export default async function ForgotPage() {
  return (
    <AuthFrame>
      <ForgotForm
        rules={accountFormRules()}
        byEmail={await getResetByEmail()}
      />
    </AuthFrame>
  );
}
