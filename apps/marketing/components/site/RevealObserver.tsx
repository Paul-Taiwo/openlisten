'use client';

import { useEffect } from 'react';

import { REDUCED_MOTION_QUERY, REVEAL_THRESHOLD } from '../../lib/constants.ts';

export function RevealObserver() {
  useEffect(() => {
    if (matchMedia(REDUCED_MOTION_QUERY).matches) return;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: REVEAL_THRESHOLD },
    );
    document.querySelectorAll('.reveal').forEach((element) => {
      observer.observe(element);
    });
    return () => {
      observer.disconnect();
    };
  }, []);

  return null;
}
