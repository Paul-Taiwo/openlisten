export function packLine(packNames: string[]): string {
  if (packNames.length === 0) return 'No region pack';
  return `${packNames.join(', ')} ${packNames.length === 1 ? 'pack' : 'packs'} active`;
}
