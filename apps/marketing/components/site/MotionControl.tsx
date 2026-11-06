'use client';

import { useEffect, useState } from 'react';

import { useReducedMotion } from '../../hooks/useReducedMotion.ts';

interface MotionChoice {
  reduced: boolean;
  paused: boolean;
}

export function MotionControl() {
  const reduced = useReducedMotion();
  const [choice, setChoice] = useState<MotionChoice | null>(null);
  const paused = choice?.reduced === reduced ? choice.paused : reduced;

  useEffect(() => {
    document.body.classList.toggle('paused', paused);
    if (paused) {
      document.querySelectorAll('.reveal').forEach((element) => {
        element.classList.add('visible');
      });
    }
  }, [paused]);

  return (
    <button
      className="motion-control"
      id="motion"
      aria-pressed={paused}
      aria-label={paused ? 'Play animations' : 'Pause animations'}
      onClick={() => {
        setChoice({ reduced, paused: !paused });
      }}
    >
      {paused ? '▷' : 'Ⅱ'}
    </button>
  );
}
