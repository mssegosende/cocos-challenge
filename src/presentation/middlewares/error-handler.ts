import type { NextFunction, Request, Response } from 'express';
import { InvalidOrderError, NotFoundError, OrderNotCancellableError } from '../../domain/errors';
import { getErrorCode } from '../../shared/get-error-code';

// Express recognizes an error handler by its four parameters, so `_next` stays.
export function errorHandler(error: unknown, _request: Request, response: Response, _next: NextFunction): void {
  if (error instanceof NotFoundError) {
    response.status(404).json({ error: error.message });
    return;
  }
  if (error instanceof InvalidOrderError) {
    response.status(400).json({ error: 'Invalid request', fields: [{ field: error.field, message: error.message }] });
    return;
  }
  if (error instanceof OrderNotCancellableError) {
    response.status(409).json({ error: error.message });
    return;
  }

  // express.json errors arrive with their own status (400 malformed JSON, 413 over the limit) and a message
  // that can echo the body: keep the status, replace the message.
  const clientStatus = getClientErrorStatus(error);
  if (clientStatus !== null) {
    const message = clientStatus === 413 ? 'Request body too large' : 'Malformed request body';
    response.status(clientStatus).json({ error: message });
    return;
  }

  // No stack and no Postgres message in the response or the log.
  console.error(`Unhandled error (${getErrorCode(error)})`);
  response.status(500).json({ error: 'Internal server error' });
}

function getClientErrorStatus(error: unknown): number | null {
  if (typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number') {
    return error.status >= 400 && error.status < 500 ? error.status : null;
  }
  return null;
}
