'use client';

import type { ReactNode } from 'react';

import type { LabelOption } from '../../lib/types.ts';
import { ChoiceMenu } from '../ChoiceMenu.tsx';

export function RelabelMenu({
  value,
  options,
  open,
  onOpenChange,
  onChoose,
  onEscape,
  onCloseFocus,
  children,
}: {
  value: string | null;
  options: LabelOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChoose: (option: LabelOption) => void;
  onEscape: () => void;
  onCloseFocus: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <ChoiceMenu
      title="Correct label"
      value={value ?? ''}
      options={options.map((option) => ({
        value: option.id,
        name: option.name,
      }))}
      open={open}
      onOpenChange={onOpenChange}
      onEscape={onEscape}
      onCloseFocus={onCloseFocus}
      onChange={(id) => {
        const option = options.find((candidate) => candidate.id === id);
        if (option !== undefined) onChoose(option);
      }}
    >
      {children}
    </ChoiceMenu>
  );
}
