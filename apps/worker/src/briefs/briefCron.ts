export function briefCron(time: string): string {
  const [hours, minutes] = time.split(':').map(Number);
  return `${String(minutes)} ${String(hours)} * * *`;
}
