import { HOME_PATH } from '../constants.ts';

export function feedUrl(params: Record<string, string>): string {
  return `${HOME_PATH}?${new URLSearchParams(params).toString()}`;
}
