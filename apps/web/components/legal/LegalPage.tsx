import Link from 'next/link';
import { connection } from 'next/server';

import {
  LEGAL_HOST_PLACEHOLDER,
  LOGIN_PATH,
  PRIVACY_PATH,
  TERMS_PATH,
} from '../../lib/constants.ts';
import { serverConfig } from '../../lib/server/serverConfig.ts';
import type { LegalDocument } from '../../lib/types.ts';
import { ThemeToggle } from '../ThemeToggle.tsx';
import { Wordmark } from '../Wordmark.tsx';

export async function LegalPage({ document }: { document: LegalDocument }) {
  await connection();
  const { host } = new URL(serverConfig().APP_URL);
  return (
    <main className="signin-page">
      <header className="signin-header">
        <Wordmark />
        <ThemeToggle />
      </header>
      <article className="legal-page">
        <h1>{document.title}</h1>
        <p className="legal-updated">Last updated {document.updated}</p>
        {document.intro.map((paragraph) => (
          <p key={paragraph}>
            {paragraph.replace(LEGAL_HOST_PLACEHOLDER, host)}
          </p>
        ))}
        {document.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </section>
        ))}
        <nav className="legal-links" aria-label="Legal">
          <Link href={TERMS_PATH}>Terms</Link>
          <Link href={PRIVACY_PATH}>Privacy policy</Link>
          <Link href={LOGIN_PATH}>Sign in</Link>
        </nav>
      </article>
    </main>
  );
}
