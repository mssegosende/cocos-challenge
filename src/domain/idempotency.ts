import { createHash } from 'node:crypto';
import type { OrderRequest } from './order';

const KEY_LIFETIME_MS = 24 * 60 * 60 * 1000;

// Hashes the validated request, not the raw body: other key order or "1000" vs "1000.00" is the same request.
export function fingerprintOrderRequest(request: OrderRequest): string {
  const canonical = [
    request.userId,
    request.instrumentId,
    request.side,
    request.type,
    request.size ?? null,
    request.amount === undefined ? null : request.amount.toFixed(2),
    request.price === undefined ? null : request.price.toFixed(2),
  ];
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function expiredBefore(now: Date): Date {
  return new Date(now.getTime() - KEY_LIFETIME_MS);
}

export function isExpired(createdAt: Date, now: Date): boolean {
  return createdAt < expiredBefore(now);
}
