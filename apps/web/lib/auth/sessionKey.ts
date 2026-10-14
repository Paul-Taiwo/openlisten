export function sessionKey(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}
