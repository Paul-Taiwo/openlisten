export function escapeLinearMarkdown(text: string): string {
  return text.replace(/[\\*_~`|<>[\]()#!]/g, '\\$&');
}
