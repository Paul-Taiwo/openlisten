import type { Metadata } from 'next';

import { LegalPage } from '../../components/legal/LegalPage.tsx';
import { PRIVACY_DOCUMENT } from '../../lib/constants.ts';

export const metadata: Metadata = { title: PRIVACY_DOCUMENT.title };

export default function PrivacyPage() {
  return <LegalPage document={PRIVACY_DOCUMENT} />;
}
