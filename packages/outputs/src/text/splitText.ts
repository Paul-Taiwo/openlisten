export function splitText(
  text: string,
  limit: number,
  encode: (character: string) => string = (character) => character,
): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const character of text) {
    const part = encode(character);
    if (current.length + part.length > limit) {
      chunks.push(current);
      current = '';
    }
    current += part;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}
