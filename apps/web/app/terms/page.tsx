import type { Metadata } from 'next';

import { LegalPage } from '../../components/legal/LegalPage.tsx';
import { TERMS_DOCUMENT } from '../../lib/constants.ts';

export const metadata: Metadata = { title: TERMS_DOCUMENT.title };

export default function TermsPage() {
  return <LegalPage document={TERMS_DOCUMENT} />;
}
