const CENTS_DIGITS = 2;

export function formatCents(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: CENTS_DIGITS,
    maximumFractionDigits: CENTS_DIGITS,
  }).format(value);
}
