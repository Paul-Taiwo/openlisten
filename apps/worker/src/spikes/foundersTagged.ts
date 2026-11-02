import { X_HANDLE_MENTION } from '../constants.ts';

export function foundersTagged(text: string, founders: Set<string>): string[] {
  return [
    ...new Set(
      [...text.matchAll(X_HANDLE_MENTION)].flatMap((match) =>
        match[1] === undefined ? [] : [match[1].toLowerCase()],
      ),
    ),
  ].filter((handle) => founders.has(handle));
}
