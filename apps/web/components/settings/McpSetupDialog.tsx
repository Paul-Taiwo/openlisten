'use client';

import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState } from 'react';

import { MCP_DOCS_URL, MCP_SETUP } from '../../lib/constants.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import {
  Dialog,
  DialogClose,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog.tsx';

export function McpSetupDialog() {
  const [copy, setCopy] = useState<{ command: string; ok: boolean } | null>(
    null,
  );
  const copyCommand = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopy({ command, ok: true });
    } catch {
      setCopy({ command, ok: false });
    }
  };
  return (
    <Dialog
      onOpenChange={() => {
        setCopy(null);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
        >
          View setup
        </Button>
      </DialogTrigger>
      <DialogPortal>
        <DialogOverlay className="bg-(--overlay)" />
        <DialogPrimitive.Content
          aria-describedby="mcp-setup-lead"
          className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[640px] -translate-1/2 overflow-y-auto rounded-xl bg-paper p-6 shadow-lg outline-none dark:bg-surface"
        >
          <div className="mb-3 flex items-center justify-between gap-4">
            <DialogTitle className="text-lg font-semibold">
              Use Openlisten from an agent
            </DialogTitle>
            <DialogClose asChild>
              <Button
                type="button"
                variant="ghost"
                aria-label="Close"
                className="h-[34px] w-8 max-sm:size-11"
              >
                <Icon name="x" />
              </Button>
            </DialogClose>
          </div>
          <p id="mcp-setup-lead" className="mb-5 text-muted-foreground">
            Replace /path/to/openlisten with your install path. No tokens are
            filled in.
          </p>
          {MCP_SETUP.map((section) => (
            <section key={section.heading} className="mb-5">
              <h3 className="mb-1 font-semibold">{section.heading}</h3>
              <p className="mb-3 text-xs text-muted-foreground">
                {section.body}
              </p>
              <ul className="grid gap-3">
                {section.commands.map((item) => (
                  <li key={item.command} className="grid gap-1">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-medium">{item.label}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          void copyCommand(item.command);
                        }}
                        className="h-7 px-2 text-xs text-brand max-sm:h-11"
                      >
                        <Icon name="copy" className="size-4" />
                        {copy?.command !== item.command
                          ? 'Copy'
                          : copy.ok
                            ? 'Copied'
                            : 'Couldn’t copy'}
                      </Button>
                    </div>
                    <code className="block overflow-x-auto rounded-md bg-fill p-3 text-xs whitespace-pre dark:bg-canvas">
                      {item.command}
                    </code>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <p aria-live="polite" className="sr-only">
            {copy === null
              ? ''
              : copy.ok
                ? 'Command copied.'
                : 'Couldn’t copy. Select the command and copy it.'}
          </p>
          <p className="text-xs text-muted-foreground">
            The Claude Desktop config and the full guide are in the README,
            under “Use it from Claude or Codex (MCP)”.{' '}
            <a
              href={MCP_DOCS_URL}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-brand"
            >
              Open the guide
            </a>
          </p>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
