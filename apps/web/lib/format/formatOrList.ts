export function formatOrList(values: readonly (string | number)[]): string {
  return new Intl.ListFormat('en-GB', { type: 'disjunction' }).format(
    values.map(String),
  );
}
