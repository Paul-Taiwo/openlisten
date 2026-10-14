export function clipText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let preview = '';
  for (const character of text) {
    if (preview.length + character.length > limit - 1) break;
    preview += character;
  }
  return `${preview}…`;
}
