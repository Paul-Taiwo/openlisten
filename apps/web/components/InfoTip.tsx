'use client';

import { Popover as PopoverPrimitive } from 'radix-ui';

import { INFO_TIP_CLOSE } from '../lib/constants.ts';
import { Icon } from './Icon.tsx';
import { Button } from './ui/button.tsx';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover.tsx';

export function InfoTip({ topic, text }: { topic: string; text: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`About ${topic}`}
          className="info-tip"
        >
          <Icon name="info" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-(--width-popover) rounded-lg text-sm">
        <p>{text}</p>
        <PopoverPrimitive.Close asChild>
          <Button variant="ghost" className="mt-3 h-8">
            {INFO_TIP_CLOSE}
          </Button>
        </PopoverPrimitive.Close>
      </PopoverContent>
    </Popover>
  );
}
