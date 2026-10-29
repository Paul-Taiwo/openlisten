'use client';

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

export function useOneTimeLink(onLeave: () => void) {
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const reveal = useRef(0);
  const epoch = useRef(0);
  const leave = useRef(onLeave);

  useEffect(() => {
    leave.current = onLeave;
  });

  useEffect(() => {
    const clear = () => {
      epoch.current += 1;
      reveal.current += 1;
      flushSync(() => {
        setLink(null);
        setCopied(false);
        leave.current();
      });
    };
    window.addEventListener('pagehide', clear);
    window.addEventListener('pageshow', clear);
    return () => {
      epoch.current += 1;
      reveal.current += 1;
      window.removeEventListener('pagehide', clear);
      window.removeEventListener('pageshow', clear);
    };
  }, []);

  return {
    link,
    copied,
    request: () => {
      const version = epoch.current;
      return () => epoch.current === version;
    },
    show: (next: string) => {
      reveal.current += 1;
      setCopied(false);
      setLink(next);
    },
    copy: (fallback: () => void) => {
      if (link === null) return;
      const shown = reveal.current;
      navigator.clipboard.writeText(link).then(
        () => {
          if (reveal.current === shown) setCopied(true);
        },
        () => {
          if (reveal.current === shown) fallback();
        },
      );
    },
    done: () => {
      reveal.current += 1;
      setLink(null);
      setCopied(false);
    },
  };
}
