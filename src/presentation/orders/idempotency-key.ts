import type { Request } from 'express';

export const IDEMPOTENCY_KEY_FIELD = 'Idempotency-Key';

export const PRINTABLE_ASCII_KEY = /^[\x20-\x7E]{1,255}$/;

export type IdempotencyKeyResult = { success: true; key: string } | { success: false; message: string };

export function readIdempotencyKey(request: Request): IdempotencyKeyResult {
  // Node joins repeated headers with ", ", which would hide a second key: count them in rawHeaders.
  const values: string[] = [];
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    if (request.rawHeaders[index].toLowerCase() === 'idempotency-key') {
      values.push(request.rawHeaders[index + 1]);
    }
  }
  if (values.length === 0) {
    return { success: false, message: 'Required header' };
  }
  if (values.length > 1) {
    return { success: false, message: 'Send exactly one Idempotency-Key' };
  }

  // The IETF draft sends the key as a quoted string; most clients send it bare. Both mean the same key.
  const [value] = values;
  const key = value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
  if (!PRINTABLE_ASCII_KEY.test(key)) {
    return { success: false, message: 'Expected 1 to 255 printable ASCII characters' };
  }
  return { success: true, key };
}
