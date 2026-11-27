import Decimal from 'decimal.js';
import type { ValueTransformer } from 'typeorm';

// NUMERIC arrives from pg as a string: money never becomes a JS number.
export const decimalTransformer: ValueTransformer = {
  // TypeORM also passes null and find operators (Not(IsNull())) here: only Decimals are converted.
  to: (value: unknown) => (value instanceof Decimal ? value.toFixed() : value),
  from: (value: string | null) => (value === null ? null : new Decimal(value)),
};
