import Image from 'next/image';
import type { ReactNode } from 'react';

import listeningIllustration from '../../public/brand/listening-social.png';

import { ThemeToggle } from '../ThemeToggle.tsx';
import { Wordmark } from '../Wordmark.tsx';

export function SignInFrame({ children }: { children: ReactNode }) {
  return (
    <main className="signin-page">
      <header className="signin-header">
        <Wordmark />
        <ThemeToggle />
      </header>
      <div className="signin-card">
        <section className="signin-art" aria-label="Welcome to Openlisten">
          <p className="signin-kicker">A SPACE TO LISTEN</p>
          <Image
            src={listeningIllustration}
            alt="An indigo ear surrounded by colourful conversation bubbles and X, Reddit, GitHub and Bluesky silhouettes"
            width={1024}
            height={1024}
            priority
            className="signin-artwork"
          />
          <h2>A clear place to listen.</h2>
          <p className="signin-art-lead">
            The conversations that matter.
            <br />
            The context to know what’s next.
          </p>
          <div className="signin-art-footer">
            <span>Open source. Self-hosted.</span>
            <span>Your keys. Your control.</span>
          </div>
        </section>
        <section className="signin-content">{children}</section>
      </div>
      <footer className="signin-footer">
        Openlisten · A quieter way to stay close to your customers.
      </footer>
    </main>
  );
}
