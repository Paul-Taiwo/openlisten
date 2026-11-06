'use client';

import { useEffect, useRef } from 'react';

import {
  INBOX_DETAIL_MAX_HEIGHT,
  INBOX_FIXED_HEIGHT,
  INBOX_MIN_HEIGHT,
  INBOX_SCROLL_GUTTER,
  INBOX_SIZE_MESSAGE,
  INBOX_VIEWPORT_GUTTER,
} from '../../lib/constants.ts';
import type { InboxSizeMessage } from '../../lib/types.ts';

export function InboxFrame() {
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let size: InboxSizeMessage | null = null;
    let detailOpen = false;
    let beforeDetail = 0;
    let resizeFrame = 0;

    const resize = () => {
      if (!size) return;
      const height = size.detailOpen
        ? Math.max(
            INBOX_MIN_HEIGHT,
            Math.min(
              window.innerHeight - INBOX_VIEWPORT_GUTTER,
              INBOX_DETAIL_MAX_HEIGHT,
            ),
          )
        : size.flow
          ? Math.max(INBOX_MIN_HEIGHT, size.height)
          : INBOX_FIXED_HEIGHT;
      frame.style.height = `${String(Math.ceil(height))}px`;
    };

    const receive = (event: MessageEvent<InboxSizeMessage>) => {
      if (
        event.origin !== location.origin ||
        event.source !== frame.contentWindow ||
        event.data.type !== INBOX_SIZE_MESSAGE
      ) {
        return;
      }
      const opening = event.data.mobile && event.data.detailOpen && !detailOpen;
      const closing = detailOpen && !event.data.detailOpen;
      if (opening) beforeDetail = window.scrollY;
      detailOpen = event.data.mobile && event.data.detailOpen;
      document.documentElement.classList.toggle(
        'inbox-detail-open',
        detailOpen,
      );
      size = event.data;
      resize();
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        if (opening) {
          window.scrollTo({
            top:
              window.scrollY +
              frame.getBoundingClientRect().top -
              INBOX_SCROLL_GUTTER,
            behavior: 'instant',
          });
        }
        if (closing)
          window.scrollTo({ top: beforeDetail, behavior: 'instant' });
      });
    };

    window.addEventListener('message', receive);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('message', receive);
      window.removeEventListener('resize', resize);
      cancelAnimationFrame(resizeFrame);
    };
  }, []);

  return (
    <iframe
      ref={frameRef}
      src="/inbox"
      title="Openlisten inbox with invented sample data"
      loading="lazy"
    />
  );
}
