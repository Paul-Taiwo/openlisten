'use client';

import { useRef } from 'react';
import type { PointerEvent, ReactNode } from 'react';

import { POINTER_DAMPING, REDUCED_MOTION_QUERY } from '../../lib/constants.ts';

export function EarScene({ children }: { children: ReactNode }) {
  const frame = useRef(0);

  const follow = (event: PointerEvent<HTMLDivElement>) => {
    if (
      document.body.classList.contains('paused') ||
      matchMedia(REDUCED_MOTION_QUERY).matches ||
      event.pointerType === 'touch'
    ) {
      return;
    }
    const scene = event.currentTarget;
    const { clientX, clientY } = event;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const box = scene.getBoundingClientRect();
      scene.style.setProperty(
        '--mx',
        String((clientX - box.left - box.width / 2) / POINTER_DAMPING),
      );
      scene.style.setProperty(
        '--my',
        String((clientY - box.top - box.height / 2) / POINTER_DAMPING),
      );
    });
  };

  const settle = (event: PointerEvent<HTMLDivElement>) => {
    cancelAnimationFrame(frame.current);
    event.currentTarget.style.setProperty('--mx', '0');
    event.currentTarget.style.setProperty('--my', '0');
  };

  return (
    <div
      className="hero-art"
      id="ear-scene"
      onPointerMove={follow}
      onPointerLeave={settle}
    >
      {children}
    </div>
  );
}
