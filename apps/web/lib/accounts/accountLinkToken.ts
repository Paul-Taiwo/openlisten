export function accountLinkToken(fragment: string): string | null {
  const values = new URLSearchParams(fragment.replace(/^#/, '')).getAll(
    'token',
  );
  const [token] = values;
  return values.length === 1 && token !== '' ? (token ?? null) : null;
}
