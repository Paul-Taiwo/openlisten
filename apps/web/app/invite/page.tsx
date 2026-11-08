import type { Metadata } from 'next';

import { AuthFrame } from '../../components/accounts/AuthFrame.tsx';
import { InvitationForm } from './InvitationForm.tsx';

export const metadata: Metadata = {
  title: 'Invitation',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default function InvitationPage() {
  return (
    <AuthFrame>
      <InvitationForm />
    </AuthFrame>
  );
}
