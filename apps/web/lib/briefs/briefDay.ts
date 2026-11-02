import { formatDate } from '../format/formatDate.ts';

export function briefDay(date: string): string {
  return formatDate(new Date(`${date}T00:00:00Z`), 'UTC', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}
