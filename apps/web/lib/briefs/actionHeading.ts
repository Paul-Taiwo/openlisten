import { COUNT_WORDS } from '../constants.ts';

export function actionHeading(count: number): string {
  const word = COUNT_WORDS[count - 1] ?? String(count);
  return `${word} ${count === 1 ? 'thing' : 'things'} to act on`;
}
