import type Decimal from 'decimal.js';

// Money and percentages as strings with 2 decimals: a JSON number becomes a float on arrival.
export function toTwoDecimals(value: Decimal | null): string | null {
  return value === null ? null : value.toFixed(2);
}
