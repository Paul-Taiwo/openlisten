export function typingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
      target.closest(
        '[role="menu"],[role="dialog"]:not([data-feed-shortcuts])',
      ) !== null)
  );
}
