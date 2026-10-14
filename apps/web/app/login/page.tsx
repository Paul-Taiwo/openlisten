import type { Metadata } from 'next';

import { Wordmark } from '../../components/Wordmark.tsx';
import { LoginForm } from './LoginForm.tsx';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  return (
    <main className="grid min-h-dvh sm:grid-cols-[1.1fr_1fr]">
      <section className="hidden flex-col bg-sidebar p-8 sm:flex">
        <Wordmark />
        <h2 className="mt-8 mb-6 max-w-[6.75em] text-3xl font-medium">
          Hear what needs your attention.
        </h2>
        <p className="max-w-[22em] leading-[1.6] text-muted-foreground">
          Public conversations, local context and clear next steps. In an
          instance you control.
        </p>
        <figure className="mt-8 max-w-[390px] border-t py-6">
          <figcaption className="text-xs text-muted-foreground">
            An example from the listening desk
          </figcaption>
          <blockquote className="mt-[16.5px] leading-[1.6] font-medium">
            “My transfer still dey pending.”
          </blockquote>
          <div className="mt-4 flex items-center gap-3">
            <span className="rounded-sm bg-paper px-2 py-1 text-xs leading-[1.4] font-medium text-intent-complaint">
              Pending transfer
            </span>
            <span className="rounded-sm bg-paper px-2 py-1 text-xs leading-[1.4] font-medium text-intent-complaint">
              Complaint
            </span>
          </div>
          <p className="mt-3.5 text-xs">Invented post · Nigeria pack</p>
        </figure>
        <p className="mt-auto text-xs text-muted-foreground">
          Open source. Self-hosted. Your keys.
        </p>
      </section>
      <section className="grid items-start bg-paper px-4 py-8 max-sm:text-base sm:items-center sm:border-l sm:p-8">
        <div className="mx-auto mt-8 w-full max-w-[360px] sm:mt-0">
          <Wordmark className="mb-8 sm:hidden" />
          <LoginForm />
          <p className="mt-[35px] text-xs text-muted-foreground sm:hidden">
            Open source. Self-hosted. Your keys.
          </p>
        </div>
      </section>
    </main>
  );
}
